-- SplitRide: full database setup. Paste into Supabase → SQL Editor → Run (once).

-- SplitRide initial schema.
--
-- Principles
--   * Every table is scoped to a bike group of at most two riders.
--   * Clients can READ their own group's rows through RLS. All WRITES go
--     through SECURITY DEFINER functions below, which validate membership,
--     amounts and state on the server. Nothing financial trusts the client.
--   * One active ride per bike is enforced by a partial unique index, so two
--     phones pressing Start at the same moment cannot both win.
--   * A ride's fuel use snapshots the mileage in effect when it ended.
--     Changing mileage never rewrites history; recalculation is explicit.
--   * GPS points can only be written to a ride that is active and was
--     started by the caller.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Rider' check (char_length(display_name) between 1 and 40),
  created_at   timestamptz not null default now()
);

create table public.bike_groups (
  id             uuid primary key default gen_random_uuid(),
  invite_code    text not null unique,
  bike_name      text not null check (char_length(bike_name) between 1 and 40),
  plate          text check (char_length(plate) <= 20),
  km_per_litre   numeric(6,2) not null default 35 check (km_per_litre > 0 and km_per_litre <= 200),
  tank_capacity_l numeric(5,2) not null default 15 check (tank_capacity_l > 0 and tank_capacity_l <= 50),
  low_fuel_km    numeric(5,1) not null default 6 check (low_fuel_km >= 0 and low_fuel_km <= 100),
  created_by     uuid not null references public.profiles (id),
  created_at     timestamptz not null default now()
);

create table public.group_members (
  group_id  uuid not null references public.bike_groups (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id);

create table public.rides (
  id            uuid primary key default gen_random_uuid(),
  group_id      uuid not null references public.bike_groups (id) on delete cascade,
  started_by    uuid not null references public.profiles (id),
  rider_ids     uuid[] not null check (cardinality(rider_ids) between 1 and 2),
  status        text not null default 'active' check (status in ('active', 'completed', 'discarded')),
  source        text not null default 'manual' check (source in ('manual', 'auto')),
  started_at    timestamptz not null default now(),
  ended_at      timestamptz,
  distance_km   numeric(8,3) check (distance_km >= 0 and distance_km <= 1000),
  km_per_litre  numeric(6,2) check (km_per_litre > 0),
  from_label    text check (char_length(from_label) <= 60),
  to_label      text check (char_length(to_label) <= 60),
  updated_at    timestamptz not null default now(),
  check ((status = 'active') = (ended_at is null))
);
-- The race-condition guard: at most one active ride per bike.
create unique index rides_one_active_per_group on public.rides (group_id) where status = 'active';
create index rides_group_time_idx on public.rides (group_id, started_at desc);

create table public.ride_points (
  ride_id     uuid not null references public.rides (id) on delete cascade,
  seq         integer not null check (seq >= 0),
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  accuracy_m  real,
  speed_ms    real,
  recorded_at timestamptz not null,
  primary key (ride_id, seq)
);

-- Who changed a finished ride, and what it was before. Corrections are kept, never silently overwritten.
create table public.ride_edits (
  id         bigint generated always as identity primary key,
  ride_id    uuid not null references public.rides (id) on delete cascade,
  edited_by  uuid not null references public.profiles (id),
  before     jsonb not null,
  after      jsonb not null,
  reason     text check (char_length(reason) <= 200),
  created_at timestamptz not null default now()
);

create table public.fuel_purchases (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  at         timestamptz not null default now(),
  litres     numeric(6,3) not null check (litres > 0 and litres <= 50),
  amount     numeric(10,2) not null check (amount > 0 and amount <= 10000),
  paid_by    uuid not null references public.profiles (id),
  station    text check (char_length(station) <= 60),
  created_by uuid not null references public.profiles (id),
  voided_at  timestamptz,
  voided_by  uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index fuel_purchases_group_idx on public.fuel_purchases (group_id, at);

create table public.fuel_contributions (
  purchase_id uuid not null references public.fuel_purchases (id) on delete cascade,
  user_id     uuid not null references public.profiles (id),
  amount      numeric(10,2) not null check (amount >= 0),
  primary key (purchase_id, user_id)
);

create table public.settlement_payments (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  from_user  uuid not null references public.profiles (id),
  to_user    uuid not null references public.profiles (id),
  amount     numeric(10,2) not null check (amount > 0 and amount <= 100000),
  created_by uuid not null references public.profiles (id),
  at         timestamptz not null default now(),
  check (from_user <> to_user)
);

create table public.push_tokens (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  token      text not null,
  platform   text not null default 'android',
  updated_at timestamptz not null default now(),
  primary key (user_id, token)
);

-- ---------------------------------------------------------------- helpers

create or replace function public.is_member(g uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = g and user_id = auth.uid());
$$;

create or replace function public.require_member(g uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if not public.is_member(g) then raise exception 'Not a member of this bike' using errcode = '42501'; end if;
end $$;

-- New auth user -> profile row.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 'Rider'))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- RLS

alter table public.profiles            enable row level security;
alter table public.bike_groups         enable row level security;
alter table public.group_members       enable row level security;
alter table public.rides               enable row level security;
alter table public.ride_points         enable row level security;
alter table public.ride_edits          enable row level security;
alter table public.fuel_purchases      enable row level security;
alter table public.fuel_contributions  enable row level security;
alter table public.settlement_payments enable row level security;
alter table public.push_tokens         enable row level security;

-- Profiles: yourself, and your bike partner.
create policy profiles_read on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from group_members a join group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = profiles.id)
);
create policy profiles_update_self on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

create policy groups_read   on public.bike_groups   for select using (public.is_member(id));
create policy members_read  on public.group_members for select using (public.is_member(group_id));
create policy rides_read    on public.rides         for select using (public.is_member(group_id));
create policy points_read   on public.ride_points   for select using (
  exists (select 1 from rides r where r.id = ride_id and public.is_member(r.group_id)));
create policy edits_read    on public.ride_edits    for select using (
  exists (select 1 from rides r where r.id = ride_id and public.is_member(r.group_id)));
create policy purchases_read on public.fuel_purchases for select using (public.is_member(group_id));
create policy contrib_read  on public.fuel_contributions for select using (
  exists (select 1 from fuel_purchases p where p.id = purchase_id and public.is_member(p.group_id)));
create policy payments_read on public.settlement_payments for select using (public.is_member(group_id));
create policy tokens_own    on public.push_tokens for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- No insert/update/delete policies on group data: writes go through the functions below.
revoke insert, update, delete on public.bike_groups, public.group_members, public.rides, public.ride_points,
  public.ride_edits, public.fuel_purchases, public.fuel_contributions, public.settlement_payments
  from anon, authenticated;

-- ---------------------------------------------------------------- realtime

alter publication supabase_realtime add table
  public.rides, public.fuel_purchases, public.fuel_contributions, public.settlement_payments,
  public.bike_groups, public.group_members;

-- SplitRide server functions. Every write to group data goes through here.
-- Errors use stable message codes the app maps to friendly English text:
--   NOT_SIGNED_IN, NOT_MEMBER, BIKE_FULL, BAD_CODE, BIKE_BUSY, NO_PARTNER,
--   RIDE_NOT_FOUND, RIDE_NOT_ACTIVE, NOT_YOUR_RIDE, BAD_DISTANCE, BAD_AMOUNT,
--   BAD_SPLIT, NOT_STALE

-- ---------------------------------------------------------------- utils

create or replace function public.gen_invite_code()
returns text language plpgsql volatile as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I
  code text := '';
  b bytea := extensions.gen_random_bytes(8);
begin
  for i in 0..7 loop
    code := code || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
    if i = 3 then code := code || '-'; end if;
  end loop;
  return code;
end $$;

-- Great-circle distance along a ride's stored (already filtered) points.
create or replace function public.ride_points_km(r uuid)
returns numeric language sql stable security definer set search_path = public as $$
  with p as (
    select lat, lng,
           lag(lat) over (order by seq) as plat,
           lag(lng) over (order by seq) as plng
    from ride_points where ride_id = r
  )
  select coalesce(round(sum(
    2 * 6371.0088 * asin(sqrt(
      power(sin(radians(lat - plat) / 2), 2) +
      cos(radians(plat)) * cos(radians(lat)) * power(sin(radians(lng - plng) / 2), 2)
    ))
  )::numeric, 3), 0)
  from p where plat is not null;
$$;

create or replace function public.partner_of(g uuid, u uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select user_id from group_members where group_id = g and user_id <> u limit 1;
$$;

create or replace function public.assert_member(g uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  if not exists (select 1 from group_members where group_id = g and user_id = auth.uid()) then
    raise exception 'NOT_MEMBER';
  end if;
end $$;

-- ---------------------------------------------------------------- profile & bike

create or replace function public.set_display_name(p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  update profiles set display_name = left(trim(p_name), 40) where id = auth.uid();
end $$;

create or replace function public.create_bike(p_bike_name text, p_plate text default null)
returns bike_groups language plpgsql security definer set search_path = public as $$
declare g bike_groups;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  loop
    begin
      insert into bike_groups (invite_code, bike_name, plate, created_by)
      values (gen_invite_code(), left(trim(p_bike_name), 40), nullif(left(trim(p_plate), 20), ''), auth.uid())
      returning * into g;
      exit;
    exception when unique_violation then -- invite code collision, try again
    end;
  end loop;
  insert into group_members (group_id, user_id) values (g.id, auth.uid());
  return g;
end $$;

create or replace function public.join_bike(p_code text)
returns bike_groups language plpgsql security definer set search_path = public as $$
declare g bike_groups; n int;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  -- Lock the bike row so two people joining at once cannot both become member #2.
  select * into g from bike_groups where invite_code = upper(trim(p_code)) for update;
  if not found then raise exception 'BAD_CODE'; end if;
  if exists (select 1 from group_members where group_id = g.id and user_id = auth.uid()) then
    return g;
  end if;
  select count(*) into n from group_members where group_id = g.id;
  if n >= 2 then raise exception 'BIKE_FULL'; end if;
  insert into group_members (group_id, user_id) values (g.id, auth.uid());
  return g;
end $$;

create or replace function public.update_bike(
  p_group uuid,
  p_bike_name text default null,
  p_plate text default null,
  p_km_per_litre numeric default null,
  p_tank_capacity_l numeric default null,
  p_low_fuel_km numeric default null)
returns bike_groups language plpgsql security definer set search_path = public as $$
declare g bike_groups;
begin
  perform assert_member(p_group);
  -- Changing mileage affects future rides only. Past rides keep their snapshot.
  update bike_groups set
    bike_name       = coalesce(left(trim(p_bike_name), 40), bike_name),
    plate           = coalesce(left(trim(p_plate), 20), plate),
    km_per_litre    = coalesce(p_km_per_litre, km_per_litre),
    tank_capacity_l = coalesce(p_tank_capacity_l, tank_capacity_l),
    low_fuel_km     = coalesce(p_low_fuel_km, low_fuel_km)
  where id = p_group returning * into g;
  return g;
end $$;

-- ---------------------------------------------------------------- rides

create or replace function public.start_ride(p_group uuid, p_together boolean default false, p_source text default 'manual')
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; mate uuid; busy rides;
begin
  perform assert_member(p_group);
  if p_source not in ('manual', 'auto') then raise exception 'BAD_SOURCE'; end if;
  mate := partner_of(p_group, auth.uid());
  if p_together and mate is null then raise exception 'NO_PARTNER'; end if;
  begin
    insert into rides (group_id, started_by, rider_ids, source)
    values (p_group, auth.uid(),
            case when p_together then array[auth.uid(), mate] else array[auth.uid()] end,
            p_source)
    returning * into r;
  exception when unique_violation then
    -- The partial unique index decided: someone else already has the bike.
    select * into busy from rides where group_id = p_group and status = 'active';
    if busy.started_by = auth.uid() then return busy; end if; -- idempotent retry from the same rider
    raise exception 'BIKE_BUSY' using detail = busy.id::text;
  end;
  return r;
end $$;

create or replace function public.set_ride_together(p_ride uuid, p_together boolean)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; mate uuid; after_ids uuid[];
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.status = 'discarded' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if not (auth.uid() = any (r.rider_ids)) and not p_together then raise exception 'NOT_YOUR_RIDE'; end if;
  mate := partner_of(r.group_id, r.started_by);
  if p_together and mate is null then raise exception 'NO_PARTNER'; end if;
  after_ids := case when p_together then array[r.started_by, mate] else array[r.started_by] end;
  if after_ids = r.rider_ids then return r; end if;
  if r.status = 'completed' then
    insert into ride_edits (ride_id, edited_by, before, after)
    values (r.id, auth.uid(), jsonb_build_object('rider_ids', r.rider_ids), jsonb_build_object('rider_ids', after_ids));
  end if;
  update rides set rider_ids = after_ids, updated_at = now() where id = p_ride returning * into r;
  return r;
end $$;

-- Batch upload of accepted GPS points. Only while the ride is active, only by its rider.
create or replace function public.add_ride_points(p_ride uuid, p_points jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare r rides; n int;
begin
  select * into r from rides where id = p_ride;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  if r.started_by <> auth.uid() then raise exception 'NOT_YOUR_RIDE'; end if;
  if r.status <> 'active' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) > 600 then raise exception 'BAD_POINTS'; end if;
  insert into ride_points (ride_id, seq, lat, lng, accuracy_m, speed_ms, recorded_at)
  select p_ride, (e ->> 'seq')::int, (e ->> 'lat')::float8, (e ->> 'lng')::float8,
         (e ->> 'accuracy')::real, (e ->> 'speed')::real, to_timestamp((e ->> 't')::float8 / 1000)
  from jsonb_array_elements(p_points) e
  where to_timestamp((e ->> 't')::float8 / 1000) between r.started_at - interval '2 minutes' and now() + interval '2 minutes'
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.end_ride(p_ride uuid, p_distance_km numeric, p_ended_at timestamptz default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; g bike_groups; ended timestamptz; hours numeric;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  if r.started_by <> auth.uid() then raise exception 'NOT_YOUR_RIDE'; end if;
  if r.status = 'completed' then return r; end if; -- idempotent retry
  if r.status <> 'active' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  ended := least(coalesce(p_ended_at, now()), now());
  if ended < r.started_at then ended := now(); end if;
  hours := greatest(extract(epoch from ended - r.started_at) / 3600, 1.0 / 3600);
  -- Physical sanity: no negative distance, no average above 130 km/h.
  if p_distance_km is null or p_distance_km < 0 or p_distance_km / hours > 130 then
    raise exception 'BAD_DISTANCE';
  end if;
  select * into g from bike_groups where id = r.group_id;
  update rides set status = 'completed', ended_at = ended, distance_km = round(p_distance_km, 3),
                   km_per_litre = g.km_per_litre, updated_at = now()
  where id = p_ride returning * into r;
  return r;
end $$;

-- "Not on the bike": throw the ride away. Kept as discarded, with an edit record.
create or replace function public.discard_ride(p_ride uuid, p_reason text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.started_by <> auth.uid() then raise exception 'NOT_YOUR_RIDE'; end if;
  if r.status = 'discarded' then return r; end if;
  insert into ride_edits (ride_id, edited_by, before, after, reason)
  values (r.id, auth.uid(), jsonb_build_object('status', r.status), jsonb_build_object('status', 'discarded'), left(p_reason, 200));
  update rides set status = 'discarded', ended_at = coalesce(ended_at, now()), updated_at = now()
  where id = p_ride returning * into r;
  return r;
end $$;

-- A phone that died mid-ride must not lock the bike forever. After 30 minutes
-- without a new GPS point, either rider may close it using the stored route.
create or replace function public.release_stale_ride(p_group uuid)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; g bike_groups; last_seen timestamptz; km numeric;
begin
  perform assert_member(p_group);
  select * into r from rides where group_id = p_group and status = 'active' for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  select coalesce(max(recorded_at), r.started_at) into last_seen from ride_points where ride_id = r.id;
  if last_seen > now() - interval '30 minutes' then raise exception 'NOT_STALE'; end if;
  km := ride_points_km(r.id);
  select * into g from bike_groups where id = p_group;
  insert into ride_edits (ride_id, edited_by, before, after, reason)
  values (r.id, auth.uid(), jsonb_build_object('status', 'active'),
          jsonb_build_object('status', 'completed', 'distance_km', km), 'Closed after the phone stopped reporting');
  update rides set status = 'completed', ended_at = greatest(last_seen, started_at), distance_km = km,
                   km_per_litre = g.km_per_litre, updated_at = now()
  where id = r.id returning * into r;
  return r;
end $$;

-- Explicit recalculation: the only way a finished ride's mileage changes.
create or replace function public.recalculate_ride(p_ride uuid, p_km_per_litre numeric, p_reason text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.status <> 'completed' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if p_km_per_litre is null or p_km_per_litre <= 0 or p_km_per_litre > 200 then raise exception 'BAD_MILEAGE'; end if;
  insert into ride_edits (ride_id, edited_by, before, after, reason)
  values (r.id, auth.uid(), jsonb_build_object('km_per_litre', r.km_per_litre),
          jsonb_build_object('km_per_litre', p_km_per_litre), left(p_reason, 200));
  update rides set km_per_litre = p_km_per_litre, updated_at = now() where id = p_ride returning * into r;
  return r;
end $$;

-- ---------------------------------------------------------------- fuel & money

-- p_contributions: [{"user_id": "...", "amount": 150}, ...] and must add up to p_amount.
create or replace function public.add_fuel_purchase(
  p_group uuid, p_litres numeric, p_amount numeric, p_paid_by uuid,
  p_contributions jsonb, p_station text default null, p_at timestamptz default null)
returns fuel_purchases language plpgsql security definer set search_path = public as $$
declare p fuel_purchases; total numeric; bad int;
begin
  perform assert_member(p_group);
  if p_litres is null or p_litres <= 0 or p_litres > 50 then raise exception 'BAD_AMOUNT'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000 then raise exception 'BAD_AMOUNT'; end if;
  -- Sanity on price per litre (INR): catches swapped fields and typos.
  if p_amount / p_litres not between 50 and 250 then raise exception 'BAD_AMOUNT'; end if;
  if not exists (select 1 from group_members where group_id = p_group and user_id = p_paid_by) then
    raise exception 'NOT_MEMBER';
  end if;
  if jsonb_typeof(p_contributions) <> 'array' or jsonb_array_length(p_contributions) = 0 then raise exception 'BAD_SPLIT'; end if;
  select coalesce(sum((e ->> 'amount')::numeric), 0),
         count(*) filter (where (e ->> 'amount')::numeric < 0
                            or not exists (select 1 from group_members m
                                           where m.group_id = p_group and m.user_id = (e ->> 'user_id')::uuid))
    into total, bad
  from jsonb_array_elements(p_contributions) e;
  if bad > 0 or abs(total - p_amount) > 0.01 then raise exception 'BAD_SPLIT'; end if;

  insert into fuel_purchases (group_id, at, litres, amount, paid_by, station, created_by)
  values (p_group, least(coalesce(p_at, now()), now()), round(p_litres, 3), round(p_amount, 2), p_paid_by,
          nullif(left(trim(p_station), 60), ''), auth.uid())
  returning * into p;
  insert into fuel_contributions (purchase_id, user_id, amount)
  select p.id, (e ->> 'user_id')::uuid, sum((e ->> 'amount')::numeric)
  from jsonb_array_elements(p_contributions) e
  group by (e ->> 'user_id')::uuid;
  return p;
end $$;

-- Mistaken entries are voided, not deleted, so the history stays honest.
create or replace function public.void_fuel_purchase(p_purchase uuid)
returns fuel_purchases language plpgsql security definer set search_path = public as $$
declare p fuel_purchases;
begin
  select * into p from fuel_purchases where id = p_purchase for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(p.group_id);
  if p.voided_at is not null then return p; end if;
  update fuel_purchases set voided_at = now(), voided_by = auth.uid() where id = p_purchase returning * into p;
  return p;
end $$;

create or replace function public.record_payment(p_group uuid, p_from uuid, p_to uuid, p_amount numeric)
returns settlement_payments language plpgsql security definer set search_path = public as $$
declare s settlement_payments;
begin
  perform assert_member(p_group);
  if p_from = p_to then raise exception 'BAD_AMOUNT'; end if;
  if (select count(*) from group_members where group_id = p_group and user_id in (p_from, p_to)) <> 2 then
    raise exception 'NOT_MEMBER';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000 then raise exception 'BAD_AMOUNT'; end if;
  insert into settlement_payments (group_id, from_user, to_user, amount, created_by)
  values (p_group, p_from, p_to, round(p_amount, 2), auth.uid())
  returning * into s;
  return s;
end $$;

-- ---------------------------------------------------------------- grants

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.set_display_name(text),
  public.create_bike(text, text),
  public.join_bike(text),
  public.update_bike(uuid, text, text, numeric, numeric, numeric),
  public.start_ride(uuid, boolean, text),
  public.set_ride_together(uuid, boolean),
  public.add_ride_points(uuid, jsonb),
  public.end_ride(uuid, numeric, timestamptz),
  public.discard_ride(uuid, text),
  public.release_stale_ride(uuid),
  public.recalculate_ride(uuid, numeric, text),
  public.add_fuel_purchase(uuid, numeric, numeric, uuid, jsonb, text, timestamptz),
  public.void_fuel_purchase(uuid),
  public.record_payment(uuid, uuid, uuid, numeric),
  public.is_member(uuid)
to authenticated;
-- Newer Supabase projects do not grant table access to API roles by default.
-- Reads are still filtered row-by-row by the RLS policies in the init migration.
grant usage on schema public to authenticated;
grant select on public.profiles, public.bike_groups, public.group_members, public.rides, public.ride_points,
  public.ride_edits, public.fuel_purchases, public.fuel_contributions, public.settlement_payments
  to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.push_tokens to authenticated;
revoke all on all tables in schema public from anon;

-- 4: service reminders and real mileage from full-tank refills.

alter table public.bike_groups
  add column if not exists service_interval_km integer not null default 3000
    check (service_interval_km between 500 and 20000),
  add column if not exists last_service_at timestamptz not null default now();

alter table public.fuel_purchases
  add column if not exists full_tank boolean not null default false;

-- Same rules as before, plus "filled to full". Dropped first so supabase-js
-- named-argument calls never hit two overloads.
drop function if exists public.add_fuel_purchase(uuid, numeric, numeric, uuid, jsonb, text, timestamptz);
create function public.add_fuel_purchase(
  p_group uuid, p_litres numeric, p_amount numeric, p_paid_by uuid,
  p_contributions jsonb, p_station text default null, p_at timestamptz default null,
  p_full boolean default false)
returns fuel_purchases language plpgsql security definer set search_path = public as $$
declare p fuel_purchases; total numeric; bad int;
begin
  perform assert_member(p_group);
  if p_litres is null or p_litres <= 0 or p_litres > 50 then raise exception 'BAD_AMOUNT'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000 then raise exception 'BAD_AMOUNT'; end if;
  if p_amount / p_litres not between 50 and 250 then raise exception 'BAD_AMOUNT'; end if;
  if not exists (select 1 from group_members where group_id = p_group and user_id = p_paid_by) then
    raise exception 'NOT_MEMBER';
  end if;
  if jsonb_typeof(p_contributions) <> 'array' or jsonb_array_length(p_contributions) = 0 then raise exception 'BAD_SPLIT'; end if;
  select coalesce(sum((e ->> 'amount')::numeric), 0),
         count(*) filter (where (e ->> 'amount')::numeric < 0
                            or not exists (select 1 from group_members m
                                           where m.group_id = p_group and m.user_id = (e ->> 'user_id')::uuid))
    into total, bad
  from jsonb_array_elements(p_contributions) e;
  if bad > 0 or abs(total - p_amount) > 0.01 then raise exception 'BAD_SPLIT'; end if;

  insert into fuel_purchases (group_id, at, litres, amount, paid_by, station, created_by, full_tank)
  values (p_group, least(coalesce(p_at, now()), now()), round(p_litres, 3), round(p_amount, 2), p_paid_by,
          nullif(left(trim(p_station), 60), ''), auth.uid(), coalesce(p_full, false))
  returning * into p;
  insert into fuel_contributions (purchase_id, user_id, amount)
  select p.id, (e ->> 'user_id')::uuid, sum((e ->> 'amount')::numeric)
  from jsonb_array_elements(p_contributions) e
  group by (e ->> 'user_id')::uuid;
  return p;
end $$;

-- Either rider may change the interval or log a service (both share the bike).
create or replace function public.set_service(p_group uuid, p_interval_km integer default null, p_serviced boolean default false)
returns bike_groups language plpgsql security definer set search_path = public as $$
declare b bike_groups;
begin
  perform assert_member(p_group);
  if p_interval_km is not null and p_interval_km not between 500 and 20000 then raise exception 'BAD_AMOUNT'; end if;
  update bike_groups
     set service_interval_km = coalesce(p_interval_km, service_interval_km),
         last_service_at = case when p_serviced then now() else last_service_at end
   where id = p_group
  returning * into b;
  return b;
end $$;

revoke execute on function public.add_fuel_purchase(uuid, numeric, numeric, uuid, jsonb, text, timestamptz, boolean) from public, anon;
revoke execute on function public.set_service(uuid, integer, boolean) from public, anon;
grant execute on function public.add_fuel_purchase(uuid, numeric, numeric, uuid, jsonb, text, timestamptz, boolean) to authenticated;
grant execute on function public.set_service(uuid, integer, boolean) to authenticated;


-- 5: rides added by hand, edits with a reason, a permanent change history
--    both riders can see, and owner controls for the bike code.
--
-- Rules
--   * Every change to shared data is written to activity_log by a trigger on
--     the table itself, so no code path can change a ride, a refill, a
--     payment, the bike or its riders without leaving a record. Clients can
--     read the log but can never write, edit or delete it.
--   * Changing an existing ride or refill needs a reason.
--   * A ride added by hand cannot overlap another ride on the same bike: one
--     bike cannot be in two places at once.
--   * Only the person who created the bike can remove a rider or change the
--     invite code.

-- ---------------------------------------------------------------- columns

alter table public.rides drop constraint if exists rides_source_check;
alter table public.rides add constraint rides_source_check check (source in ('manual', 'auto', 'entered'));
alter table public.rides add column if not exists note text check (char_length(note) <= 120);

-- ---------------------------------------------------------------- history

create table if not exists public.activity_log (
  id         bigint generated always as identity primary key,
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  actor      uuid references public.profiles (id) on delete set null,
  actor_name text not null,
  kind       text not null check (kind in (
               'ride_added', 'ride_edited', 'ride_deleted',
               'fuel_added', 'fuel_edited', 'fuel_deleted',
               'payment', 'member_joined', 'member_removed', 'bike_edited', 'service', 'code_changed')),
  target_id  uuid,
  before     jsonb,
  after      jsonb,
  reason     text check (char_length(reason) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists activity_log_group_idx on public.activity_log (group_id, created_at desc);

alter table public.activity_log enable row level security;
drop policy if exists activity_read on public.activity_log;
create policy activity_read on public.activity_log for select using (public.is_member(group_id));
revoke insert, update, delete, truncate on public.activity_log from anon, authenticated;
grant select on public.activity_log to authenticated;

-- Writes one history row. Internal only: not callable from the app.
create or replace function public.log_activity(g uuid, k text, target uuid, b jsonb, a jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare who uuid := auth.uid(); nm text;
begin
  -- A bike being deleted takes its history with it; nothing to record.
  if not exists (select 1 from bike_groups where id = g) then return; end if;
  select display_name into nm from profiles where id = who;
  insert into activity_log (group_id, actor, actor_name, kind, target_id, before, after, reason)
  values (g, who, coalesce(nm, case when who is null then 'SplitRide' else 'Rider' end), k, target, b, a,
          left(nullif(trim(current_setting('splitride.reason', true)), ''), 200));
end $$;

-- {key: value} for only the keys whose value differs, before and after.
create or replace function public.changed_keys(o jsonb, n jsonb, keys text[])
returns jsonb language plpgsql immutable as $$
declare k text; b jsonb := '{}'; a jsonb := '{}';
begin
  foreach k in array keys loop
    if (o -> k) is distinct from (n -> k) then
      b := b || jsonb_build_object(k, o -> k);
      a := a || jsonb_build_object(k, n -> k);
    end if;
  end loop;
  return jsonb_build_object('before', b, 'after', a);
end $$;

create or replace function public.set_reason(p_reason text)
returns void language plpgsql volatile as $$
begin
  perform set_config('splitride.reason', coalesce(left(trim(p_reason), 200), ''), true);
end $$;

-- ---------------------------------------------------------------- triggers

create or replace function public.trg_rides_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare d jsonb;
  keys constant text[] := array['distance_km', 'rider_ids', 'started_at', 'ended_at', 'km_per_litre', 'note'];
begin
  if tg_op = 'INSERT' then
    if new.source = 'entered' then
      perform log_activity(new.group_id, 'ride_added', new.id, null,
        jsonb_build_object('distance_km', new.distance_km, 'rider_ids', new.rider_ids,
                           'started_at', new.started_at, 'ended_at', new.ended_at, 'note', new.note));
    end if;
    return new;
  end if;
  if new.status = 'discarded' and old.status <> 'discarded' then
    perform log_activity(new.group_id, 'ride_deleted', new.id,
      jsonb_build_object('distance_km', old.distance_km, 'rider_ids', old.rider_ids,
                         'started_at', old.started_at, 'ended_at', old.ended_at, 'status', old.status), null);
  elsif old.status = 'completed' and new.status = 'completed' then
    d := changed_keys(to_jsonb(old), to_jsonb(new), keys);
    if d -> 'after' <> '{}'::jsonb then
      perform log_activity(new.group_id, 'ride_edited', new.id, d -> 'before', d -> 'after');
    end if;
  end if;
  return new;
end $$;

drop trigger if exists rides_log on public.rides;
create trigger rides_log after insert or update on public.rides
  for each row execute function public.trg_rides_log();

create or replace function public.trg_fuel_log()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform log_activity(new.group_id, 'fuel_added', new.id, null,
      jsonb_build_object('litres', new.litres, 'amount', new.amount, 'paid_by', new.paid_by,
                         'station', new.station, 'full_tank', new.full_tank, 'at', new.at));
  elsif old.voided_at is null and new.voided_at is not null then
    perform log_activity(new.group_id, 'fuel_deleted', new.id,
      jsonb_build_object('litres', old.litres, 'amount', old.amount, 'paid_by', old.paid_by, 'at', old.at), null);
  end if;
  -- Field edits are logged by edit_fuel_purchase, which also records the split.
  return new;
end $$;

drop trigger if exists fuel_log on public.fuel_purchases;
create trigger fuel_log after insert or update on public.fuel_purchases
  for each row execute function public.trg_fuel_log();

-- Contributions can only change through edit_fuel_purchase, which logs them;
-- anything else touching them (an admin, a future function) is still recorded.
create or replace function public.trg_contrib_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare p fuel_purchases;
begin
  if current_setting('splitride.fuel_edit', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    -- inserted together with a new purchase in add_fuel_purchase
    if exists (select 1 from fuel_purchases where id = new.purchase_id and created_at = now()) then return new; end if;
    select * into p from fuel_purchases where id = new.purchase_id;
  else
    select * into p from fuel_purchases where id = old.purchase_id;
  end if;
  if p.id is not null then
    perform log_activity(p.group_id, 'fuel_edited', p.id,
      case when tg_op = 'INSERT' then null else jsonb_build_object('contribution', to_jsonb(old)) end,
      case when tg_op = 'DELETE' then null else jsonb_build_object('contribution', to_jsonb(new)) end);
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists contrib_guard on public.fuel_contributions;
create trigger contrib_guard after insert or update or delete on public.fuel_contributions
  for each row execute function public.trg_contrib_guard();

create or replace function public.trg_payment_log()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform log_activity(new.group_id, 'payment', new.id, null,
    jsonb_build_object('from', new.from_user, 'to', new.to_user, 'amount', new.amount));
  return new;
end $$;

drop trigger if exists payment_log on public.settlement_payments;
create trigger payment_log after insert on public.settlement_payments
  for each row execute function public.trg_payment_log();

create or replace function public.trg_members_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  select display_name into nm from profiles where id = coalesce(new.user_id, old.user_id);
  if tg_op = 'INSERT' then
    -- the very first member is the creator; "created the bike" needs no entry
    if (select created_by from bike_groups where id = new.group_id) <> new.user_id then
      perform log_activity(new.group_id, 'member_joined', new.user_id, null, jsonb_build_object('user_id', new.user_id, 'name', nm));
    end if;
    return new;
  end if;
  perform log_activity(old.group_id, 'member_removed', old.user_id, jsonb_build_object('user_id', old.user_id, 'name', nm), null);
  return old;
end $$;

drop trigger if exists members_log on public.group_members;
create trigger members_log after insert or delete on public.group_members
  for each row execute function public.trg_members_log();

create or replace function public.trg_bike_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare d jsonb;
begin
  if new.invite_code is distinct from old.invite_code then
    perform log_activity(new.id, 'code_changed', new.id, null, null);
  end if;
  if new.last_service_at is distinct from old.last_service_at then
    perform log_activity(new.id, 'service', new.id, null, jsonb_build_object('last_service_at', new.last_service_at));
  end if;
  d := changed_keys(to_jsonb(old), to_jsonb(new),
         array['bike_name', 'plate', 'km_per_litre', 'tank_capacity_l', 'low_fuel_km', 'service_interval_km']);
  if d -> 'after' <> '{}'::jsonb then
    perform log_activity(new.id, 'bike_edited', new.id, d -> 'before', d -> 'after');
  end if;
  return new;
end $$;

drop trigger if exists bike_log on public.bike_groups;
create trigger bike_log after update on public.bike_groups
  for each row execute function public.trg_bike_log();

-- ---------------------------------------------------------------- rides by hand

create or replace function public.check_ride_window(
  p_group uuid, p_ride uuid, p_started timestamptz, p_ended timestamptz, p_km numeric)
returns void language plpgsql stable security definer set search_path = public as $$
declare hours numeric;
begin
  if p_started is null or p_ended is null or p_ended <= p_started then raise exception 'BAD_TIME'; end if;
  if p_ended > now() + interval '2 minutes' then raise exception 'BAD_TIME'; end if;
  if p_started < now() - interval '90 days' then raise exception 'TOO_OLD'; end if;
  if p_ended - p_started > interval '12 hours' or p_ended - p_started < interval '1 minute' then raise exception 'BAD_TIME'; end if;
  hours := extract(epoch from p_ended - p_started) / 3600;
  if p_km is null or p_km <= 0 or p_km > 500 or p_km / hours > 130 then raise exception 'BAD_DISTANCE'; end if;
  if exists (
    select 1 from rides r
    where r.group_id = p_group and r.status <> 'discarded' and r.id is distinct from p_ride
      and tstzrange(r.started_at, coalesce(r.ended_at, now())) && tstzrange(p_started, p_ended)
  ) then raise exception 'RIDE_OVERLAP'; end if;
end $$;

create or replace function public.check_riders(p_group uuid, p_riders uuid[])
returns uuid[] language plpgsql stable security definer set search_path = public as $$
declare clean uuid[];
begin
  select array_agg(distinct x) into clean from unnest(p_riders) x;
  if clean is null or cardinality(clean) not between 1 and 2 then raise exception 'BAD_RIDERS'; end if;
  if (select count(*) from group_members where group_id = p_group and user_id = any (clean)) <> cardinality(clean) then
    raise exception 'BAD_RIDERS';
  end if;
  return clean;
end $$;

-- A ride the phone missed (no phone, tracking was off). Recorded with who added it.
create or replace function public.add_past_ride(
  p_group uuid, p_started_at timestamptz, p_ended_at timestamptz, p_distance_km numeric,
  p_rider_ids uuid[], p_note text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; riders uuid[]; g bike_groups;
begin
  perform assert_member(p_group);
  riders := check_riders(p_group, p_rider_ids);
  -- Lock the bike so two people adding the same trip at once cannot both pass the overlap check.
  select * into g from bike_groups where id = p_group for update;
  perform check_ride_window(p_group, null, p_started_at, p_ended_at, p_distance_km);
  insert into rides (group_id, started_by, rider_ids, status, source, started_at, ended_at, distance_km, km_per_litre, note)
  values (p_group, auth.uid(), riders, 'completed', 'entered', p_started_at, p_ended_at,
          round(p_distance_km, 3), g.km_per_litre, nullif(left(trim(p_note), 120), ''))
  returning * into r;
  return r;
end $$;

-- Correct a finished ride. Either rider may do it; the old values stay in the history.
create or replace function public.edit_ride(
  p_ride uuid, p_reason text,
  p_distance_km numeric default null, p_started_at timestamptz default null,
  p_ended_at timestamptz default null, p_rider_ids uuid[] default null, p_note text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; riders uuid[];
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.status <> 'completed' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  riders := case when p_rider_ids is null then r.rider_ids else check_riders(r.group_id, p_rider_ids) end;
  perform 1 from bike_groups where id = r.group_id for update;
  perform check_ride_window(r.group_id, r.id, coalesce(p_started_at, r.started_at), coalesce(p_ended_at, r.ended_at),
                            coalesce(p_distance_km, r.distance_km));
  perform set_reason(p_reason);
  update rides set
    distance_km = round(coalesce(p_distance_km, distance_km), 3),
    started_at  = coalesce(p_started_at, started_at),
    ended_at    = coalesce(p_ended_at, ended_at),
    rider_ids   = riders,
    note        = case when p_note is null then note else nullif(left(trim(p_note), 120), '') end,
    updated_at  = now()
  where id = p_ride returning * into r;
  return r;
end $$;

-- Either rider may now remove a wrong ride; who did it and why is kept.
create or replace function public.discard_ride(p_ride uuid, p_reason text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.status = 'discarded' then return r; end if;
  -- An active ride belongs to its rider; only they can throw it away.
  if r.status = 'active' and r.started_by <> auth.uid() then raise exception 'NOT_YOUR_RIDE'; end if;
  if r.started_by <> auth.uid() and char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform set_reason(p_reason);
  insert into ride_edits (ride_id, edited_by, before, after, reason)
  values (r.id, auth.uid(), jsonb_build_object('status', r.status), jsonb_build_object('status', 'discarded'), left(p_reason, 200));
  update rides set status = 'discarded', ended_at = coalesce(ended_at, now()), updated_at = now()
  where id = p_ride returning * into r;
  return r;
end $$;

-- ---------------------------------------------------------------- fuel edits

create or replace function public.edit_fuel_purchase(
  p_purchase uuid, p_reason text, p_litres numeric, p_amount numeric, p_paid_by uuid,
  p_contributions jsonb, p_at timestamptz default null, p_station text default null, p_full boolean default null)
returns fuel_purchases language plpgsql security definer set search_path = public as $$
declare p fuel_purchases; before_c jsonb; after_c jsonb; total numeric; bad int; d jsonb;
begin
  select * into p from fuel_purchases where id = p_purchase for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(p.group_id);
  if p.voided_at is not null then raise exception 'NOT_FOUND'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if p_litres is null or p_litres <= 0 or p_litres > 50 then raise exception 'BAD_AMOUNT'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000 then raise exception 'BAD_AMOUNT'; end if;
  if p_amount / p_litres not between 50 and 250 then raise exception 'BAD_AMOUNT'; end if;
  if p_at is not null and (p_at > now() + interval '2 minutes' or p_at < now() - interval '90 days') then raise exception 'BAD_TIME'; end if;
  if not exists (select 1 from group_members where group_id = p.group_id and user_id = p_paid_by) then raise exception 'NOT_MEMBER'; end if;
  if jsonb_typeof(p_contributions) <> 'array' or jsonb_array_length(p_contributions) = 0 then raise exception 'BAD_SPLIT'; end if;
  select coalesce(sum((e ->> 'amount')::numeric), 0),
         count(*) filter (where (e ->> 'amount')::numeric < 0
                            or not exists (select 1 from group_members m
                                           where m.group_id = p.group_id and m.user_id = (e ->> 'user_id')::uuid))
    into total, bad
  from jsonb_array_elements(p_contributions) e;
  if bad > 0 or abs(total - p_amount) > 0.01 then raise exception 'BAD_SPLIT'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'amount', amount) order by user_id), '[]')
    into before_c from fuel_contributions where purchase_id = p.id;

  perform set_config('splitride.fuel_edit', 'on', true);
  delete from fuel_contributions where purchase_id = p.id;
  insert into fuel_contributions (purchase_id, user_id, amount)
  select p.id, (e ->> 'user_id')::uuid, sum((e ->> 'amount')::numeric)
  from jsonb_array_elements(p_contributions) e
  group by (e ->> 'user_id')::uuid
  having sum((e ->> 'amount')::numeric) > 0;
  perform set_config('splitride.fuel_edit', 'off', true);

  select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'amount', amount) order by user_id), '[]')
    into after_c from fuel_contributions where purchase_id = p.id;

  d := changed_keys(
    to_jsonb(p) || jsonb_build_object('split', before_c),
    jsonb_build_object('litres', round(p_litres, 3), 'amount', round(p_amount, 2), 'paid_by', p_paid_by,
                       'at', to_jsonb(coalesce(p_at, p.at)), 'station', coalesce(nullif(left(trim(p_station), 60), ''), p.station),
                       'full_tank', coalesce(p_full, p.full_tank), 'split', after_c),
    array['litres', 'amount', 'paid_by', 'at', 'station', 'full_tank', 'split']);

  update fuel_purchases set
    litres = round(p_litres, 3), amount = round(p_amount, 2), paid_by = p_paid_by,
    at = coalesce(p_at, at), station = coalesce(nullif(left(trim(p_station), 60), ''), station),
    full_tank = coalesce(p_full, full_tank)
  where id = p.id returning * into p;

  perform set_reason(p_reason);
  if d -> 'after' <> '{}'::jsonb then
    perform log_activity(p.group_id, 'fuel_edited', p.id, d -> 'before', d -> 'after');
  end if;
  return p;
end $$;

drop function if exists public.void_fuel_purchase(uuid);
create function public.void_fuel_purchase(p_purchase uuid, p_reason text default null)
returns fuel_purchases language plpgsql security definer set search_path = public as $$
declare p fuel_purchases;
begin
  select * into p from fuel_purchases where id = p_purchase for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(p.group_id);
  if p.voided_at is not null then return p; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform set_reason(p_reason);
  update fuel_purchases set voided_at = now(), voided_by = auth.uid() where id = p_purchase returning * into p;
  return p;
end $$;

-- ---------------------------------------------------------------- owner controls

create or replace function public.assert_owner(g uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(g);
  if not exists (select 1 from bike_groups where id = g and created_by = auth.uid()) then raise exception 'NOT_OWNER'; end if;
end $$;

create or replace function public.remove_member(p_group uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform assert_owner(p_group);
  if p_user = auth.uid() then raise exception 'CANNOT_REMOVE_OWNER'; end if;
  if not exists (select 1 from group_members where group_id = p_group and user_id = p_user) then raise exception 'NOT_MEMBER'; end if;
  if exists (select 1 from rides where group_id = p_group and status = 'active' and started_by = p_user) then raise exception 'BIKE_BUSY'; end if;
  delete from group_members where group_id = p_group and user_id = p_user;
end $$;

-- A fresh code, so an old shared code can no longer be used to join.
create or replace function public.new_invite_code(p_group uuid)
returns bike_groups language plpgsql security definer set search_path = public as $$
declare g bike_groups;
begin
  perform assert_owner(p_group);
  loop
    begin
      update bike_groups set invite_code = gen_invite_code() where id = p_group returning * into g;
      exit;
    exception when unique_violation then
    end;
  end loop;
  return g;
end $$;

-- ---------------------------------------------------------------- grants

revoke execute on function
  public.log_activity(uuid, text, uuid, jsonb, jsonb),
  public.changed_keys(jsonb, jsonb, text[]),
  public.set_reason(text),
  public.trg_rides_log(), public.trg_fuel_log(), public.trg_contrib_guard(), public.trg_payment_log(),
  public.trg_members_log(), public.trg_bike_log(),
  public.check_ride_window(uuid, uuid, timestamptz, timestamptz, numeric),
  public.check_riders(uuid, uuid[]),
  public.assert_owner(uuid),
  public.add_past_ride(uuid, timestamptz, timestamptz, numeric, uuid[], text),
  public.edit_ride(uuid, text, numeric, timestamptz, timestamptz, uuid[], text),
  public.discard_ride(uuid, text),
  public.edit_fuel_purchase(uuid, text, numeric, numeric, uuid, jsonb, timestamptz, text, boolean),
  public.void_fuel_purchase(uuid, text),
  public.remove_member(uuid, uuid),
  public.new_invite_code(uuid)
from public, anon, authenticated;

grant execute on function
  public.add_past_ride(uuid, timestamptz, timestamptz, numeric, uuid[], text),
  public.edit_ride(uuid, text, numeric, timestamptz, timestamptz, uuid[], text),
  public.discard_ride(uuid, text),
  public.edit_fuel_purchase(uuid, text, numeric, numeric, uuid, jsonb, timestamptz, text, boolean),
  public.void_fuel_purchase(uuid, text),
  public.remove_member(uuid, uuid),
  public.new_invite_code(uuid)
to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.activity_log;
exception when duplicate_object then null; end $$;

-- 6: partner approval, objections (red flags), other expenses, odometer
--    readings, saved places, documents, petrol bill photos, and rides that
--    become "together" when both phones are on the bike.
--
-- Rules
--   * A change that raises the OTHER rider's share of the cost (a ride added
--     with them on it, a ride moved onto them, a ride marked together) waits
--     for their approval. Changes that only touch your own share do not.
--     A pending ride still counts; it is just marked until approved.
--   * Either rider can object to any finished ride with a reason (a red flag).
--     Only the person who raised it can take it back.
--   * Other expenses follow the petrol rules: edits and deletes need a reason
--     and are kept in the history.
--   * Odometer readings can only go up. A wrong one is removed with a reason.
--   * Files (bills, documents) live in a private storage bucket, under the
--     bike's folder. A driving licence or other personal file is private to
--     its owner, even from the partner.
--   * Joining a ride as "together" is checked on the server against the
--     rider's stored route. The passenger's location is compared, not stored.

-- ---------------------------------------------------------------- history kinds

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check check (kind in (
  'ride_added', 'ride_edited', 'ride_deleted', 'fuel_added', 'fuel_edited', 'fuel_deleted',
  'payment', 'member_joined', 'member_removed', 'bike_edited', 'service', 'code_changed',
  'ride_approved', 'ride_flagged', 'flag_cleared', 'ride_together', 'bill_added',
  'expense_added', 'expense_edited', 'expense_deleted', 'odometer_added', 'odometer_deleted',
  'document_saved', 'document_deleted'));

-- ---------------------------------------------------------------- rides: approval + flags

alter table public.rides
  add column if not exists pending_for uuid references public.profiles (id) on delete set null,
  add column if not exists approved_by uuid references public.profiles (id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists partner_ok boolean not null default false,
  add column if not exists flagged_by uuid references public.profiles (id) on delete set null,
  add column if not exists flag_reason text check (char_length(flag_reason) <= 200),
  add column if not exists flagged_at timestamptz;

-- km of a ride charged to u.
create or replace function public.share_km(ids uuid[], km numeric, u uuid)
returns numeric language sql immutable as $$
  select case when u = any (coalesce(ids, '{}')) then coalesce(km, 0) / cardinality(ids) else 0 end;
$$;

-- Who must approve a change made by the caller: the partner, if their share goes up.
-- The caller's own correction of a ride waiting for them settles it.
create or replace function public.approval_for(g uuid, old_ids uuid[], old_km numeric, new_ids uuid[], new_km numeric, old_pending uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare other uuid := partner_of(g, auth.uid());
begin
  if other is null then return null; end if;
  if share_km(new_ids, new_km, other) > share_km(old_ids, old_km, other) + 0.0005 then return other; end if;
  if old_pending = auth.uid() then return null; end if;
  return old_pending;
end $$;

-- Re-define: a ride added with the partner on it waits for them.
create or replace function public.add_past_ride(
  p_group uuid, p_started_at timestamptz, p_ended_at timestamptz, p_distance_km numeric,
  p_rider_ids uuid[], p_note text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; riders uuid[]; g bike_groups;
begin
  perform assert_member(p_group);
  riders := check_riders(p_group, p_rider_ids);
  select * into g from bike_groups where id = p_group for update;
  perform check_ride_window(p_group, null, p_started_at, p_ended_at, p_distance_km);
  insert into rides (group_id, started_by, rider_ids, status, source, started_at, ended_at, distance_km, km_per_litre, note, pending_for)
  values (p_group, auth.uid(), riders, 'completed', 'entered', p_started_at, p_ended_at,
          round(p_distance_km, 3), g.km_per_litre, nullif(left(trim(p_note), 120), ''),
          approval_for(p_group, array[]::uuid[], 0, riders, round(p_distance_km, 3), null))
  returning * into r;
  return r;
end $$;

create or replace function public.edit_ride(
  p_ride uuid, p_reason text,
  p_distance_km numeric default null, p_started_at timestamptz default null,
  p_ended_at timestamptz default null, p_rider_ids uuid[] default null, p_note text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; riders uuid[]; km numeric;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.status <> 'completed' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  riders := case when p_rider_ids is null then r.rider_ids else check_riders(r.group_id, p_rider_ids) end;
  km := round(coalesce(p_distance_km, r.distance_km), 3);
  perform 1 from bike_groups where id = r.group_id for update;
  perform check_ride_window(r.group_id, r.id, coalesce(p_started_at, r.started_at), coalesce(p_ended_at, r.ended_at), km);
  perform set_reason(p_reason);
  update rides set
    distance_km = km,
    started_at  = coalesce(p_started_at, started_at),
    ended_at    = coalesce(p_ended_at, ended_at),
    rider_ids   = riders,
    note        = case when p_note is null then note else nullif(left(trim(p_note), 120), '') end,
    pending_for = approval_for(r.group_id, r.rider_ids, r.distance_km, riders, km, r.pending_for),
    updated_at  = now()
  where id = p_ride returning * into r;
  return r;
end $$;

-- Re-define: the partner joining themselves counts as their approval; the
-- rider adding them after the ride ended needs it.
create or replace function public.set_ride_together(p_ride uuid, p_together boolean)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; mate uuid; after_ids uuid[]; me uuid := auth.uid();
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.status = 'discarded' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if not (me = any (r.rider_ids)) and not p_together then raise exception 'NOT_YOUR_RIDE'; end if;
  mate := partner_of(r.group_id, r.started_by);
  if p_together and mate is null then raise exception 'NO_PARTNER'; end if;
  after_ids := case when p_together then array[r.started_by, mate] else array[r.started_by] end;
  if after_ids = r.rider_ids then
    if p_together and me <> r.started_by and (not r.partner_ok or r.pending_for = me) then
      update rides set partner_ok = true, pending_for = null, approved_by = me, approved_at = now()
      where id = p_ride returning * into r;
    end if;
    return r;
  end if;
  if r.status = 'completed' then
    insert into ride_edits (ride_id, edited_by, before, after)
    values (r.id, me, jsonb_build_object('rider_ids', r.rider_ids), jsonb_build_object('rider_ids', after_ids));
  end if;
  update rides set
    rider_ids = after_ids,
    partner_ok = case when me <> started_by then p_together else partner_ok and p_together end,
    pending_for = case when status = 'completed'
                       then approval_for(group_id, r.rider_ids, distance_km, after_ids, distance_km, pending_for)
                       else pending_for end,
    updated_at = now()
  where id = p_ride returning * into r;
  return r;
end $$;

create table if not exists public.places (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 30),
  lat        double precision not null check (lat between -90 and 90),
  lng        double precision not null check (lng between -180 and 180),
  radius_m   integer not null default 150 check (radius_m between 50 and 1000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists places_group_name_idx on public.places (group_id, lower(name));

-- Place name nearest to a point, if it is inside that place's circle.
create or replace function public.place_at(g uuid, p_lat double precision, p_lng double precision)
returns text language sql stable security definer set search_path = public as $$
  select name from (
    select name, radius_m,
           2 * 6371008.8 * asin(sqrt(power(sin(radians(p_lat - lat) / 2), 2)
             + cos(radians(lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - lng) / 2), 2))) as d
    from places where group_id = g
  ) x where d <= radius_m order by d limit 1;
$$;

-- When a ride finishes: ask the partner if they were put on it without
-- joining themselves, and name its start and end from saved places.
create or replace function public.trg_rides_finish()
returns trigger language plpgsql security definer set search_path = public as $$
declare f ride_points; l ride_points;
begin
  if old.status = 'active' and new.status = 'completed' then
    if cardinality(new.rider_ids) = 2 and not new.partner_ok then
      new.pending_for := (select x from unnest(new.rider_ids) x where x <> new.started_by limit 1);
    end if;
    select * into f from ride_points where ride_id = new.id order by seq limit 1;
    select * into l from ride_points where ride_id = new.id and recorded_at <= new.ended_at + interval '1 second' order by seq desc limit 1;
    if f.ride_id is not null then
      new.from_label := place_at(new.group_id, f.lat, f.lng);
      new.to_label := place_at(new.group_id, l.lat, l.lng);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists rides_finish on public.rides;
create trigger rides_finish before update on public.rides
  for each row execute function public.trg_rides_finish();

create or replace function public.approve_ride(p_ride uuid)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.pending_for is distinct from auth.uid() then raise exception 'NOTHING_TO_APPROVE'; end if;
  update rides set pending_for = null, approved_by = auth.uid(), approved_at = now(), partner_ok = true,
    flagged_by = case when flagged_by = auth.uid() then null else flagged_by end,
    flag_reason = case when flagged_by = auth.uid() then null else flag_reason end,
    flagged_at = case when flagged_by = auth.uid() then null else flagged_at end
  where id = p_ride returning * into r;
  perform log_activity(r.group_id, 'ride_approved', r.id, null,
    jsonb_build_object('distance_km', r.distance_km, 'rider_ids', r.rider_ids, 'started_at', r.started_at));
  return r;
end $$;

-- Object to a ride: any rider, any finished ride, with a reason both can see.
create or replace function public.flag_ride(p_ride uuid, p_reason text)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.status <> 'completed' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  update rides set flagged_by = auth.uid(), flag_reason = left(trim(p_reason), 200), flagged_at = now()
  where id = p_ride returning * into r;
  perform set_reason(p_reason);
  perform log_activity(r.group_id, 'ride_flagged', r.id, null,
    jsonb_build_object('distance_km', r.distance_km, 'rider_ids', r.rider_ids, 'started_at', r.started_at));
  return r;
end $$;

create or replace function public.clear_flag(p_ride uuid)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.flagged_by is null then return r; end if;
  if r.flagged_by <> auth.uid() then raise exception 'NOT_YOUR_FLAG'; end if;
  update rides set flagged_by = null, flag_reason = null, flagged_at = null where id = p_ride returning * into r;
  perform log_activity(r.group_id, 'flag_cleared', r.id, null, jsonb_build_object('started_at', r.started_at));
  return r;
end $$;

-- The partner's phone is moving with the bike: make the ride theirs too.
-- p_points: [{"lat":..,"lng":..,"t":<ms>}, ...] from the partner's phone, at
-- least 30 s apart end to end. Each must be within 150 m of where the rider's
-- phone was within 30 s of it. Nothing from p_points is stored.
create or replace function public.auto_join_ride(p_group uuid, p_points jsonb)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; n int; matched int; span numeric;
begin
  perform assert_member(p_group);
  select * into r from rides where group_id = p_group and status = 'active' for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  if auth.uid() = any (r.rider_ids) then return r; end if;
  if jsonb_typeof(p_points) <> 'array' then raise exception 'BAD_POINTS'; end if;
  n := jsonb_array_length(p_points);
  if n < 3 or n > 20 then raise exception 'BAD_POINTS'; end if;
  select (max((e ->> 't')::numeric) - min((e ->> 't')::numeric)) / 1000 into span from jsonb_array_elements(p_points) e;
  if span < 30 then raise exception 'BAD_POINTS'; end if;
  if exists (select 1 from jsonb_array_elements(p_points) e
             where to_timestamp((e ->> 't')::float8 / 1000) not between now() - interval '5 minutes' and now() + interval '1 minute'
                or abs((e ->> 'lat')::float8) > 90 or abs((e ->> 'lng')::float8) > 180) then
    raise exception 'BAD_POINTS';
  end if;
  select count(*) into matched
  from jsonb_array_elements(p_points) e
  where exists (
    select 1 from ride_points p
    where p.ride_id = r.id
      and p.recorded_at between to_timestamp((e ->> 't')::float8 / 1000) - interval '30 seconds'
                            and to_timestamp((e ->> 't')::float8 / 1000) + interval '30 seconds'
      and 2 * 6371008.8 * asin(sqrt(power(sin(radians((e ->> 'lat')::float8 - p.lat) / 2), 2)
            + cos(radians(p.lat)) * cos(radians((e ->> 'lat')::float8))
              * power(sin(radians((e ->> 'lng')::float8 - p.lng) / 2), 2))) <= 150);
  if matched < n then raise exception 'NOT_TOGETHER'; end if;
  update rides set rider_ids = array[r.started_by, auth.uid()], partner_ok = true, updated_at = now()
  where id = r.id returning * into r;
  perform log_activity(r.group_id, 'ride_together', r.id, null, jsonb_build_object('rider_ids', r.rider_ids));
  return r;
end $$;

-- ---------------------------------------------------------------- places


-- Re-label the bike's recent rides after places change (names only; no new location data).
create or replace function public.relabel_rides(g uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update rides r set
    from_label = (select place_at(g, p.lat, p.lng) from ride_points p where p.ride_id = r.id order by p.seq limit 1),
    to_label   = (select place_at(g, p.lat, p.lng) from ride_points p
                  where p.ride_id = r.id and p.recorded_at <= r.ended_at + interval '1 second' order by p.seq desc limit 1)
  where r.group_id = g and r.status = 'completed' and r.source <> 'entered' and r.started_at > now() - interval '90 days';
end $$;

create or replace function public.save_place(p_group uuid, p_name text, p_lat double precision, p_lng double precision, p_radius integer default 150)
returns places language plpgsql security definer set search_path = public as $$
declare p places; nm text := trim(coalesce(p_name, ''));
begin
  perform assert_member(p_group);
  if char_length(nm) not between 1 and 30 then raise exception 'BAD_NAME'; end if;
  if p_lat is null or p_lng is null or abs(p_lat) > 90 or abs(p_lng) > 180 then raise exception 'BAD_POINTS'; end if;
  if p_radius is null or p_radius not between 50 and 1000 then raise exception 'BAD_AMOUNT'; end if;
  select * into p from places where group_id = p_group and lower(name) = lower(nm);
  if found then
    update places set lat = p_lat, lng = p_lng, radius_m = p_radius, name = nm where id = p.id returning * into p;
  else
    if (select count(*) from places where group_id = p_group) >= 20 then raise exception 'TOO_MANY'; end if;
    insert into places (group_id, name, lat, lng, radius_m, created_by) values (p_group, nm, p_lat, p_lng, p_radius, auth.uid())
    returning * into p;
  end if;
  perform relabel_rides(p_group);
  return p;
end $$;

create or replace function public.delete_place(p_place uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p places;
begin
  select * into p from places where id = p_place;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(p.group_id);
  delete from places where id = p_place;
  perform relabel_rides(p.group_id);
end $$;

-- ---------------------------------------------------------------- other expenses

create table if not exists public.expenses (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  at         timestamptz not null default now(),
  category   text not null check (category in ('service', 'repair', 'puncture', 'wash', 'parking', 'accessories', 'other')),
  amount     numeric(10,2) not null check (amount > 0 and amount <= 100000),
  paid_by    uuid not null references public.profiles (id),
  split      text not null default 'equal' check (split in ('equal', 'payer')),
  note       text check (char_length(note) <= 120),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  voided_at  timestamptz,
  voided_by  uuid references public.profiles (id)
);
create index if not exists expenses_group_idx on public.expenses (group_id, at);

create or replace function public.trg_expense_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare d jsonb;
begin
  if tg_op = 'INSERT' then
    perform log_activity(new.group_id, 'expense_added', new.id, null,
      jsonb_build_object('category', new.category, 'amount', new.amount, 'paid_by', new.paid_by, 'split', new.split, 'note', new.note, 'at', new.at));
  elsif old.voided_at is null and new.voided_at is not null then
    perform log_activity(new.group_id, 'expense_deleted', new.id,
      jsonb_build_object('category', old.category, 'amount', old.amount, 'paid_by', old.paid_by, 'split', old.split, 'at', old.at), null);
  else
    d := changed_keys(to_jsonb(old), to_jsonb(new), array['category', 'amount', 'paid_by', 'split', 'note', 'at']);
    if d -> 'after' <> '{}'::jsonb then
      perform log_activity(new.group_id, 'expense_edited', new.id, d -> 'before', d -> 'after');
    end if;
  end if;
  return new;
end $$;

drop trigger if exists expense_log on public.expenses;
create trigger expense_log after insert or update on public.expenses
  for each row execute function public.trg_expense_log();

create or replace function public.check_expense(g uuid, p_category text, p_amount numeric, p_paid_by uuid, p_split text, p_at timestamptz)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_category is null or p_category not in ('service', 'repair', 'puncture', 'wash', 'parking', 'accessories', 'other') then raise exception 'BAD_CATEGORY'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000 then raise exception 'BAD_AMOUNT'; end if;
  if p_split is null or p_split not in ('equal', 'payer') then raise exception 'BAD_SPLIT'; end if;
  if not exists (select 1 from group_members where group_id = g and user_id = p_paid_by) then raise exception 'NOT_MEMBER'; end if;
  if p_at is not null and (p_at > now() + interval '2 minutes' or p_at < now() - interval '365 days') then raise exception 'BAD_TIME'; end if;
end $$;

create or replace function public.add_expense(
  p_group uuid, p_category text, p_amount numeric, p_paid_by uuid,
  p_split text default 'equal', p_note text default null, p_at timestamptz default null)
returns expenses language plpgsql security definer set search_path = public as $$
declare e expenses;
begin
  perform assert_member(p_group);
  perform check_expense(p_group, p_category, p_amount, p_paid_by, p_split, p_at);
  insert into expenses (group_id, at, category, amount, paid_by, split, note, created_by)
  values (p_group, least(coalesce(p_at, now()), now()), p_category, round(p_amount, 2), p_paid_by, p_split,
          nullif(left(trim(p_note), 120), ''), auth.uid())
  returning * into e;
  return e;
end $$;

create or replace function public.edit_expense(
  p_expense uuid, p_reason text, p_category text, p_amount numeric, p_paid_by uuid,
  p_split text, p_note text default null, p_at timestamptz default null)
returns expenses language plpgsql security definer set search_path = public as $$
declare e expenses;
begin
  select * into e from expenses where id = p_expense for update;
  if not found or e.voided_at is not null then raise exception 'NOT_FOUND'; end if;
  perform assert_member(e.group_id);
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform check_expense(e.group_id, p_category, p_amount, p_paid_by, p_split, p_at);
  perform set_reason(p_reason);
  update expenses set category = p_category, amount = round(p_amount, 2), paid_by = p_paid_by, split = p_split,
    note = nullif(left(trim(p_note), 120), ''), at = coalesce(p_at, at)
  where id = p_expense returning * into e;
  return e;
end $$;

create or replace function public.void_expense(p_expense uuid, p_reason text)
returns expenses language plpgsql security definer set search_path = public as $$
declare e expenses;
begin
  select * into e from expenses where id = p_expense for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(e.group_id);
  if e.voided_at is not null then return e; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform set_reason(p_reason);
  update expenses set voided_at = now(), voided_by = auth.uid() where id = p_expense returning * into e;
  return e;
end $$;

-- ---------------------------------------------------------------- odometer

create table if not exists public.odometer_readings (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  reading_km numeric(8,1) not null check (reading_km >= 0 and reading_km < 1000000),
  at         timestamptz not null default now(),
  note       text check (char_length(note) <= 120),
  created_by uuid not null references public.profiles (id),
  voided_at  timestamptz,
  voided_by  uuid references public.profiles (id)
);
create index if not exists odometer_group_idx on public.odometer_readings (group_id, at);

create or replace function public.add_odometer(p_group uuid, p_km numeric, p_note text default null)
returns odometer_readings language plpgsql security definer set search_path = public as $$
declare o odometer_readings; prev numeric;
begin
  perform assert_member(p_group);
  perform 1 from bike_groups where id = p_group for update;
  if p_km is null or p_km < 0 or p_km >= 1000000 then raise exception 'BAD_READING'; end if;
  select reading_km into prev from odometer_readings where group_id = p_group and voided_at is null order by at desc limit 1;
  if prev is not null and (p_km < prev or p_km > prev + 20000) then raise exception 'BAD_READING'; end if;
  insert into odometer_readings (group_id, reading_km, note, created_by)
  values (p_group, round(p_km, 1), nullif(left(trim(p_note), 120), ''), auth.uid())
  returning * into o;
  perform log_activity(p_group, 'odometer_added', null, null, jsonb_build_object('reading_km', o.reading_km, 'previous_km', prev));
  return o;
end $$;

create or replace function public.void_odometer(p_reading uuid, p_reason text)
returns odometer_readings language plpgsql security definer set search_path = public as $$
declare o odometer_readings;
begin
  select * into o from odometer_readings where id = p_reading for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(o.group_id);
  if o.voided_at is not null then return o; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform set_reason(p_reason);
  update odometer_readings set voided_at = now(), voided_by = auth.uid() where id = p_reading returning * into o;
  perform log_activity(o.group_id, 'odometer_deleted', null, jsonb_build_object('reading_km', o.reading_km, 'at', o.at), null);
  return o;
end $$;

-- ---------------------------------------------------------------- files: bills + documents

alter table public.fuel_purchases add column if not exists bill_path text check (char_length(bill_path) <= 200);

-- Storage paths: <group>/bills/<file>, <group>/docs/<file>, <group>/private/<user>/<file>.
-- True when the caller may read or upload that path.
create or replace function public.can_use_file(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare parts text[] := string_to_array(coalesce(p_name, ''), '/'); g uuid;
begin
  if auth.uid() is null or cardinality(parts) < 3 then return false; end if;
  begin g := parts[1]::uuid; exception when others then return false; end;
  if not exists (select 1 from group_members where group_id = g and user_id = auth.uid()) then return false; end if;
  if parts[2] in ('bills', 'docs') then return cardinality(parts) = 3 and parts[3] <> ''; end if;
  if parts[2] = 'private' then return cardinality(parts) = 4 and parts[3] = auth.uid()::text and parts[4] <> ''; end if;
  return false;
end $$;

create or replace function public.set_fuel_bill(p_purchase uuid, p_path text)
returns fuel_purchases language plpgsql security definer set search_path = public as $$
declare p fuel_purchases;
begin
  select * into p from fuel_purchases where id = p_purchase for update;
  if not found or p.voided_at is not null then raise exception 'NOT_FOUND'; end if;
  perform assert_member(p.group_id);
  if p_path is null or p_path not like p.group_id::text || '/bills/%' or not can_use_file(p_path) then raise exception 'BAD_FILE'; end if;
  update fuel_purchases set bill_path = p_path where id = p_purchase returning * into p;
  perform log_activity(p.group_id, 'bill_added', p.id, null, jsonb_build_object('amount', p.amount, 'at', p.at));
  return p;
end $$;

create table if not exists public.documents (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  -- null: a bike document both riders see. Set: private to that rider.
  owner_id   uuid references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('plate', 'licence', 'rc', 'insurance', 'puc', 'other')),
  title      text not null check (char_length(title) between 1 and 40),
  number     text check (char_length(number) <= 40),
  expires_on date,
  file_path  text check (char_length(file_path) <= 200),
  file_type  text check (file_type in ('image/jpeg', 'image/png', 'application/pdf')),
  created_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists documents_group_idx on public.documents (group_id);

create or replace function public.save_document(
  p_group uuid, p_id uuid, p_kind text, p_title text, p_number text default null,
  p_expires date default null, p_private boolean default false,
  p_file_path text default null, p_file_type text default null)
returns documents language plpgsql security definer set search_path = public as $$
declare d documents; owner uuid := case when p_private then auth.uid() else null end; t text := trim(coalesce(p_title, ''));
begin
  perform assert_member(p_group);
  if p_kind is null or p_kind not in ('plate', 'licence', 'rc', 'insurance', 'puc', 'other') then raise exception 'BAD_CATEGORY'; end if;
  if char_length(t) not between 1 and 40 then raise exception 'BAD_NAME'; end if;
  if p_file_path is not null then
    if not can_use_file(p_file_path)
       or (owner is null and p_file_path not like p_group::text || '/docs/%')
       or (owner is not null and p_file_path not like p_group::text || '/private/' || auth.uid()::text || '/%') then
      raise exception 'BAD_FILE';
    end if;
    if p_file_type is null or p_file_type not in ('image/jpeg', 'image/png', 'application/pdf') then raise exception 'BAD_FILE'; end if;
  end if;
  if p_id is null then
    if (select count(*) from documents where group_id = p_group) >= 40 then raise exception 'TOO_MANY'; end if;
    insert into documents (group_id, owner_id, kind, title, number, expires_on, file_path, file_type, created_by)
    values (p_group, owner, p_kind, t, nullif(left(trim(p_number), 40), ''), p_expires, p_file_path,
            case when p_file_path is null then null else p_file_type end, auth.uid())
    returning * into d;
  else
    select * into d from documents where id = p_id and group_id = p_group for update;
    if not found or (d.owner_id is not null and d.owner_id <> auth.uid()) then raise exception 'NOT_FOUND'; end if;
    update documents set kind = p_kind, title = t, number = nullif(left(trim(p_number), 40), ''), expires_on = p_expires,
      owner_id = owner,
      file_path = coalesce(p_file_path, case when (owner is null) = (d.owner_id is null) then file_path end),
      file_type = case when p_file_path is not null then p_file_type
                       when (owner is null) = (d.owner_id is null) then file_type end,
      updated_at = now()
    where id = p_id returning * into d;
  end if;
  if d.owner_id is null then
    perform log_activity(p_group, 'document_saved', d.id, null, jsonb_build_object('title', d.title, 'kind', d.kind));
  end if;
  return d;
end $$;

create or replace function public.delete_document(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d documents;
begin
  select * into d from documents where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(d.group_id);
  if d.owner_id is not null and d.owner_id <> auth.uid() then raise exception 'NOT_FOUND'; end if;
  delete from documents where id = p_id;
  if d.owner_id is null then
    perform log_activity(d.group_id, 'document_deleted', d.id, jsonb_build_object('title', d.title, 'kind', d.kind), null);
  end if;
end $$;

-- ---------------------------------------------------------------- RLS + grants

alter table public.places            enable row level security;
alter table public.expenses          enable row level security;
alter table public.odometer_readings enable row level security;
alter table public.documents         enable row level security;

drop policy if exists places_read on public.places;
create policy places_read on public.places for select using (public.is_member(group_id));
drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses for select using (public.is_member(group_id));
drop policy if exists odometer_read on public.odometer_readings;
create policy odometer_read on public.odometer_readings for select using (public.is_member(group_id));
drop policy if exists documents_read on public.documents;
create policy documents_read on public.documents for select using (
  public.is_member(group_id) and (owner_id is null or owner_id = auth.uid()));

revoke insert, update, delete, truncate on public.places, public.expenses, public.odometer_readings, public.documents from anon, authenticated;
revoke select on public.places, public.expenses, public.odometer_readings, public.documents from anon;
grant select on public.places, public.expenses, public.odometer_readings, public.documents to authenticated;

revoke execute on function
  public.share_km(uuid[], numeric, uuid),
  public.approval_for(uuid, uuid[], numeric, uuid[], numeric, uuid),
  public.place_at(uuid, double precision, double precision),
  public.trg_rides_finish(), public.trg_expense_log(),
  public.relabel_rides(uuid),
  public.check_expense(uuid, text, numeric, uuid, text, timestamptz),
  public.add_past_ride(uuid, timestamptz, timestamptz, numeric, uuid[], text),
  public.edit_ride(uuid, text, numeric, timestamptz, timestamptz, uuid[], text),
  public.set_ride_together(uuid, boolean),
  public.approve_ride(uuid), public.flag_ride(uuid, text), public.clear_flag(uuid),
  public.auto_join_ride(uuid, jsonb),
  public.save_place(uuid, text, double precision, double precision, integer), public.delete_place(uuid),
  public.add_expense(uuid, text, numeric, uuid, text, text, timestamptz),
  public.edit_expense(uuid, text, text, numeric, uuid, text, text, timestamptz),
  public.void_expense(uuid, text),
  public.add_odometer(uuid, numeric, text), public.void_odometer(uuid, text),
  public.can_use_file(text), public.set_fuel_bill(uuid, text),
  public.save_document(uuid, uuid, text, text, text, date, boolean, text, text), public.delete_document(uuid)
from public, anon, authenticated;

grant execute on function
  public.add_past_ride(uuid, timestamptz, timestamptz, numeric, uuid[], text),
  public.edit_ride(uuid, text, numeric, timestamptz, timestamptz, uuid[], text),
  public.set_ride_together(uuid, boolean),
  public.approve_ride(uuid), public.flag_ride(uuid, text), public.clear_flag(uuid),
  public.auto_join_ride(uuid, jsonb),
  public.save_place(uuid, text, double precision, double precision, integer), public.delete_place(uuid),
  public.add_expense(uuid, text, numeric, uuid, text, text, timestamptz),
  public.edit_expense(uuid, text, text, numeric, uuid, text, text, timestamptz),
  public.void_expense(uuid, text),
  public.add_odometer(uuid, numeric, text), public.void_odometer(uuid, text),
  public.set_fuel_bill(uuid, text),
  public.save_document(uuid, uuid, text, text, text, date, boolean, text, text), public.delete_document(uuid),
  -- used by the storage policies below, which run as the signed-in user
  public.can_use_file(text)
to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.expenses, public.odometer_readings, public.places;
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- storage (Supabase only)

do $outer$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('splitride', 'splitride', false, 6291456, array['image/jpeg', 'image/png', 'application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
  execute 'drop policy if exists splitride_read on storage.objects';
  execute 'drop policy if exists splitride_upload on storage.objects';
  execute $p$create policy splitride_read on storage.objects for select to authenticated
           using (bucket_id = 'splitride' and public.can_use_file(name))$p$;
  -- Upload only, never overwrite or delete: a bill once attached stays as proof.
  execute $p$create policy splitride_upload on storage.objects for insert to authenticated
           with check (bucket_id = 'splitride' and public.can_use_file(name))$p$;
end
$outer$;

-- 7: real push notifications (Firebase Cloud Messaging) and the fuel left in
--    the tank, worked out on the server for the home screen widget and the
--    low-fuel push.
--
-- How a push is sent
--   A trigger calls enqueue_push(), which logs the message in
--   private.push_outbox and posts it to the "push" Edge Function with pg_net.
--   The function looks up the person's phone tokens and sends them through
--   FCM with a service account that lives only in the function's secrets.
--   The function URL and a shared secret live in private.push_config. The
--   secret is made by the database itself (never typed or stored in a file),
--   and the function checks it with push_secret_ok().
--
-- Who gets what
--   * petrol added, an expense added, an objection  -> the other rider
--   * a ride that needs your approval                -> you
--   * a ride taken together, recorded by the partner -> the passenger
--   * fuel below the bike's "low fuel" km            -> both, once per refill
--   Your own ride ending is shown by your own phone, which recorded it.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- phone tokens

-- The first schema had an unused push_tokens table that clients could write
-- directly (never used by the app). Replace it with one only the RPCs touch.
drop table if exists public.push_tokens;
create table public.push_tokens (
  token      text primary key check (char_length(token) between 20 and 4096),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  platform   text not null default 'android' check (platform in ('android', 'ios')),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
-- No policies: clients never read tokens. They are written through save_push_token.
revoke all on public.push_tokens from anon, authenticated;
-- The push Edge Function reads tokens and forgets dead ones with the service role.
grant select, delete on public.push_tokens to service_role;

create or replace function public.save_push_token(p_token text, p_platform text default 'android')
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if p_token is null or char_length(p_token) not between 20 and 4096 then raise exception 'BAD_TOKEN'; end if;
  if p_platform not in ('android', 'ios') then raise exception 'BAD_TOKEN'; end if;
  -- A phone that changed hands (or a reinstall) moves its token to the new user.
  insert into push_tokens (token, user_id, platform) values (p_token, me, p_platform)
  on conflict (token) do update set user_id = me, platform = excluded.platform, updated_at = now();
  -- Keep the 5 newest phones per person.
  delete from push_tokens where user_id = me and token in (
    select token from push_tokens where user_id = me order by updated_at desc offset 5);
end $$;

create or replace function public.drop_push_token(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from push_tokens where token = p_token and user_id = auth.uid();
$$;

-- ---------------------------------------------------------------- outbox

create table if not exists private.push_config (
  id     int primary key default 1 check (id = 1),
  url    text not null,
  secret text not null check (char_length(secret) >= 32)
);

create table if not exists private.push_outbox (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  title      text not null,
  body       text not null,
  url        text,
  created_at timestamptz not null default now()
);

create or replace function public.enqueue_push(u uuid, t text, b text, link text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cfg private.push_config; oid bigint;
begin
  if u is null or not exists (select 1 from push_tokens where user_id = u) then return; end if;
  delete from private.push_outbox where created_at < now() - interval '7 days';
  insert into private.push_outbox (user_id, title, body, url) values (u, left(t, 120), left(b, 240), link)
  returning id into oid;
  select * into cfg from private.push_config where id = 1;
  if not found or not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using cfg.url,
          jsonb_build_object('id', oid, 'user_id', u, 'title', left(t, 120), 'body', left(b, 240), 'url', link),
          jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', cfg.secret);
exception when others then
  -- A push must never stop the ride or refill from saving.
  raise warning 'push not queued: %', sqlerrm;
end $$;

-- The push function proves a call came from this database.
create or replace function public.push_secret_ok(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from private.push_config where id = 1 and secret = p);
$$;

-- Point pushes at the project's function, with a fresh random secret.
create or replace function public.set_push_url(p_url text)
returns void language sql security definer set search_path = public as $$
  insert into private.push_config (id, url, secret) values (1, p_url, replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
  on conflict (id) do update set url = excluded.url, secret = excluded.secret;
$$;

-- Everyone on the bike except u.
create or replace function public.push_others(g uuid, u uuid, t text, b text, link text default null)
returns void language plpgsql security definer set search_path = public as $$
declare m uuid;
begin
  for m in select user_id from group_members where group_id = g and user_id is distinct from u loop
    perform enqueue_push(m, t, b, link);
  end loop;
end $$;

create or replace function public.rupees(v numeric)
returns text language sql immutable as $$
  select '₹' || case when v = trunc(v) then trunc(v)::text else round(v, 2)::text end;
$$;

-- ---------------------------------------------------------------- fuel left

-- Litres estimated in the tank: refills add, finished rides use
-- distance ÷ mileage, never below empty. Same rules as the app.
create or replace function public.fuel_left(g uuid)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare e record; l numeric := 0; kpl numeric;
begin
  select km_per_litre into kpl from bike_groups where id = g;
  for e in
    select at, 0 as k, litres as v, id::text as tie from fuel_purchases where group_id = g and voided_at is null
    union all
    select ended_at, 1, distance_km / coalesce(nullif(km_per_litre, 0), kpl), 'c-' || id::text
    from rides where group_id = g and status = 'completed' and ended_at is not null
    order by 1, 2, 4
  loop
    if e.k = 0 then l := l + e.v; else l := greatest(0, l - coalesce(e.v, 0)); end if;
  end loop;
  return round(l, 3);
end $$;

-- For the widget: fuel and range of the caller's bike.
create or replace function public.fuel_status(p_group uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b bike_groups; l numeric;
begin
  perform assert_member(p_group);
  select * into b from bike_groups where id = p_group;
  l := fuel_left(p_group);
  return jsonb_build_object('bike', b.bike_name, 'litres', l, 'km', round(l * b.km_per_litre, 1),
    'low_km', b.low_fuel_km, 'tank', b.tank_capacity_l, 'at', now());
end $$;

create table if not exists private.low_fuel_sent (
  group_id    uuid primary key references public.bike_groups (id) on delete cascade,
  purchase_id uuid not null
);

-- Low fuel: both riders, once per refill.
create or replace function public.check_low_fuel(g uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b bike_groups; latest uuid; km numeric; m uuid;
begin
  select * into b from bike_groups where id = g;
  if not found then return; end if;
  select id into latest from fuel_purchases where group_id = g and voided_at is null order by at desc, id desc limit 1;
  if latest is null then return; end if;
  km := fuel_left(g) * b.km_per_litre;
  if km > b.low_fuel_km then return; end if;
  if exists (select 1 from private.low_fuel_sent where group_id = g and purchase_id = latest) then return; end if;
  insert into private.low_fuel_sent (group_id, purchase_id) values (g, latest)
  on conflict (group_id) do update set purchase_id = excluded.purchase_id;
  for m in select user_id from group_members where group_id = g loop
    perform enqueue_push(m, 'Low fuel',
      case when km < 0.5 then 'The tank of ' || b.bike_name || ' is about empty. Refill before the next ride.'
           else 'About ' || round(km)::text || ' km left on ' || b.bike_name || '. Refill soon.' end,
      '/fuel/add');
  end loop;
end $$;

-- ---------------------------------------------------------------- triggers

create or replace function public.trg_push_rides()
returns trigger language plpgsql security definer set search_path = public as $$
declare who text; finished boolean; day text; mate uuid;
begin
  select display_name into who from profiles where id = coalesce(auth.uid(), new.started_by);
  who := coalesce(who, 'Your partner');
  finished := new.status = 'completed' and (tg_op = 'INSERT' or old.status <> 'completed');
  day := to_char(new.started_at at time zone 'Asia/Kolkata', 'FMDD Mon');

  if new.status = 'completed' and new.pending_for is not null
     and (tg_op = 'INSERT' or old.pending_for is distinct from new.pending_for) then
    perform enqueue_push(new.pending_for, who || ' added a ride with you',
      round(new.distance_km, 1)::text || ' km on ' || day || '. Tap to approve or object.', '/ride/' || new.id);
  elsif finished and tg_op = 'UPDATE' and cardinality(new.rider_ids) = 2 then
    select x into mate from unnest(new.rider_ids) x where x <> new.started_by limit 1;
    perform enqueue_push(mate, 'Ride saved · together',
      round(new.distance_km, 1)::text || ' km with ' || who || ' · split 50/50', '/ride/' || new.id);
  end if;

  if new.status = 'completed' and (finished or old.distance_km is distinct from new.distance_km
                                   or old.ended_at is distinct from new.ended_at) then
    perform check_low_fuel(new.group_id);
  end if;
  return null;
exception when others then
  raise warning 'ride push skipped: %', sqlerrm;
  return null;
end $$;

drop trigger if exists push_rides on public.rides;
create trigger push_rides after insert or update on public.rides
  for each row execute function public.trg_push_rides();

-- A refill changes what is left; a refill also re-arms the low fuel push.
create or replace function public.trg_push_fuel()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform check_low_fuel(new.group_id);
  return null;
exception when others then
  raise warning 'fuel push skipped: %', sqlerrm;
  return null;
end $$;

drop trigger if exists push_fuel on public.fuel_purchases;
create trigger push_fuel after insert or update on public.fuel_purchases
  for each row execute function public.trg_push_fuel();

-- The partner's changes, from the history.
create or replace function public.trg_push_activity()
returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb := coalesce(new.after, '{}'); cat text;
begin
  if new.kind = 'fuel_added' then
    perform push_others(new.group_id, new.actor, new.actor_name || ' added petrol',
      rupees((a ->> 'amount')::numeric) || ' · ' || round((a ->> 'litres')::numeric, 1)::text || ' L'
        || case when (a ->> 'full_tank')::boolean then ' · full tank' else '' end, '/fuel');
  elsif new.kind = 'expense_added' then
    cat := initcap(coalesce(a ->> 'category', 'other'));
    perform push_others(new.group_id, new.actor, new.actor_name || ' added an expense',
      cat || ' · ' || rupees((a ->> 'amount')::numeric)
        || case when a ->> 'split' = 'payer' then '' else ' · split 50/50' end, '/expenses');
  elsif new.kind = 'ride_flagged' and new.target_id is not null then
    perform push_others(new.group_id, new.actor, new.actor_name || ' objected to a ride',
      coalesce(new.reason, 'Open the ride to see why.'), '/ride/' || new.target_id);
  end if;
  return null;
exception when others then
  raise warning 'activity push skipped: %', sqlerrm;
  return null;
end $$;

drop trigger if exists push_activity on public.activity_log;
create trigger push_activity after insert on public.activity_log
  for each row execute function public.trg_push_activity();

-- ---------------------------------------------------------------- grants

-- Private tables are only touched by the functions above (their owner).
alter table private.push_config   enable row level security;
alter table private.push_outbox   enable row level security;
alter table private.low_fuel_sent enable row level security;

revoke execute on function
  public.save_push_token(text, text), public.drop_push_token(text),
  public.enqueue_push(uuid, text, text, text), public.push_others(uuid, uuid, text, text, text),
  public.rupees(numeric), public.fuel_left(uuid), public.fuel_status(uuid), public.check_low_fuel(uuid),
  public.trg_push_rides(), public.trg_push_fuel(), public.trg_push_activity(),
  public.push_secret_ok(text), public.set_push_url(text)
from public, anon, authenticated;
grant execute on function public.push_secret_ok(text) to service_role;

grant execute on function public.save_push_token(text, text), public.drop_push_token(text), public.fuel_status(uuid)
to authenticated;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;

-- SplitRide: get your account back after reinstalling the app.
--
-- Sign-in is anonymous, so deleting the app loses the sign-in. Two ways back:
--   1. A recovery code (Settings). Only its SHA-256 hash is stored. Entering it
--      on a fresh install moves everything from the old account to the new one.
--   2. Partner approval. Joining with the bike's invite code, the rider picks
--      "I already ride this bike" and their old name; the other rider approves.
-- Either way merge_user() moves every row that points at the old account to
-- the new one, in one transaction, without firing history or push triggers,
-- then deletes the old account. Errors use stable codes the app maps to text.

-- ---------------------------------------------------------------- tables

create table if not exists private.recovery_codes (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  code_hash  text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists private.recovery_attempts (
  user_id uuid not null,
  at      timestamptz not null default now()
);
create index if not exists recovery_attempts_idx on private.recovery_attempts (user_id, at);
alter table private.recovery_codes enable row level security;
alter table private.recovery_attempts enable row level security;

create table if not exists public.reclaim_requests (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  old_user   uuid not null references public.profiles (id) on delete cascade,
  new_user   uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (group_id, old_user, new_user)
);
alter table public.reclaim_requests enable row level security;
revoke all on public.reclaim_requests from anon, authenticated;

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check check (kind in (
  'ride_added', 'ride_edited', 'ride_deleted', 'fuel_added', 'fuel_edited', 'fuel_deleted',
  'payment', 'member_joined', 'member_removed', 'bike_edited', 'service', 'code_changed',
  'ride_approved', 'ride_flagged', 'flag_cleared', 'ride_together', 'bill_added',
  'expense_added', 'expense_edited', 'expense_deleted', 'odometer_added', 'odometer_deleted',
  'document_saved', 'document_deleted', 'rider_restored'));

-- ---------------------------------------------------------------- merge

create or replace function private.recovery_hash(p text)
returns text language sql immutable as $$
  select encode(sha256(convert_to(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex');
$$;

-- Moves everything owned by p_old to p_new, then removes p_old.
create or replace function private.merge_user(p_old uuid, p_new uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record; nm text; g uuid;
begin
  if p_old is null or p_new is null or p_old = p_new then raise exception 'BAD_MERGE'; end if;
  select display_name into nm from profiles where id = p_old;

  -- Seats, codes and requests the new account made give way to the old ones.
  alter table group_members disable trigger user;
  delete from group_members where user_id = p_new
    and group_id in (select group_id from group_members where user_id = p_old);
  alter table group_members enable trigger user;
  delete from private.recovery_codes where user_id = p_new and exists (select 1 from private.recovery_codes where user_id = p_old);
  delete from reclaim_requests where old_user in (p_old, p_new) or new_user in (p_old, p_new);

  -- Every column that points at a profile.
  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass and cardinality(c.conkey) = 1
  loop
    execute format('alter table %s disable trigger user', r.tbl);
    execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_new, p_old;
    execute format('alter table %s enable trigger user', r.tbl);
  end loop;

  -- Lists of riders (rides.rider_ids).
  for r in
    select format('%I.%I', table_schema, table_name) as tbl, column_name as col
    from information_schema.columns
    where table_schema = 'public' and udt_name = '_uuid'
      and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')
  loop
    execute format('alter table %s disable trigger user', r.tbl);
    execute format('update %s set %I = array_replace(%I, $2, $1) where $2 = any(%I)', r.tbl, r.col, r.col, r.col) using p_new, p_old;
    execute format('alter table %s enable trigger user', r.tbl);
  end loop;

  -- Keep the old name, then remove the old account.
  update profiles set display_name = coalesce(nm, display_name) where id = p_new;
  begin
    delete from auth.users where id = p_old;
  exception when others then
    delete from profiles where id = p_old;
  end;
  delete from profiles where id = p_old;

  for g in select group_id from group_members where user_id = p_new loop
    perform log_activity(g, 'rider_restored', p_new, null, jsonb_build_object('name', nm));
  end loop;
end $$;

-- ---------------------------------------------------------------- recovery code

-- A new code for the signed-in rider. The old one stops working.
create or replace function public.make_recovery_code()
returns text language plpgsql security definer set search_path = public as $$
declare raw text; code text;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  raw := upper(substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 16));
  code := substr(raw, 1, 4) || '-' || substr(raw, 5, 4) || '-' || substr(raw, 9, 4) || '-' || substr(raw, 13, 4);
  insert into private.recovery_codes (user_id, code_hash) values (auth.uid(), private.recovery_hash(code))
  on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now();
  return code;
end $$;

create or replace function public.has_recovery_code()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from private.recovery_codes where user_id = auth.uid());
$$;

-- Brings the old account to this phone. Returns {name} or {error}.
create or replace function public.recover_account(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); old uuid; nm text;
begin
  if me is null then return jsonb_build_object('error', 'NOT_SIGNED_IN'); end if;
  if (select count(*) from private.recovery_attempts where user_id = me and at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('error', 'TOO_MANY_TRIES');
  end if;
  select user_id into old from private.recovery_codes where code_hash = private.recovery_hash(p_code);
  if old is null then
    insert into private.recovery_attempts (user_id) values (me);
    return jsonb_build_object('error', 'BAD_RECOVERY_CODE');
  end if;
  if old = me then return jsonb_build_object('name', (select display_name from profiles where id = me)); end if;
  select display_name into nm from profiles where id = old;
  perform private.merge_user(old, me);
  return jsonb_build_object('name', nm);
end $$;

-- ---------------------------------------------------------------- partner approval

-- Riders on the bike with this invite code, so a returning rider can pick their name.
create or replace function public.bike_riders_for_code(p_code text)
returns table (user_id uuid, name text, is_owner boolean, bike_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  return query
    select m.user_id, p.display_name, g.created_by = m.user_id, g.bike_name
    from bike_groups g
    join group_members m on m.group_id = g.id
    join profiles p on p.id = m.user_id
    where g.invite_code = upper(trim(p_code)) and m.user_id <> auth.uid()
    order by m.joined_at;
end $$;

create or replace function public.request_reclaim(p_code text, p_old uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g bike_groups; v_id uuid; nm text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into g from bike_groups where invite_code = upper(trim(p_code));
  if not found then raise exception 'BAD_CODE'; end if;
  if p_old = me or not exists (select 1 from group_members where group_id = g.id and user_id = p_old) then
    raise exception 'NOT_MEMBER';
  end if;
  if not exists (select 1 from group_members where group_id = g.id and user_id not in (p_old, me)) then
    raise exception 'NO_ONE_TO_APPROVE';
  end if;
  insert into reclaim_requests (group_id, old_user, new_user) values (g.id, p_old, me)
  on conflict (group_id, old_user, new_user) do update set created_at = now()
  returning reclaim_requests.id into v_id;
  select display_name into nm from profiles where id = p_old;
  perform push_others(g.id, p_old, 'Restore ' || coalesce(nm, 'your partner') || '''s account?',
    'Someone reinstalled SplitRide and says they are ' || coalesce(nm, 'your partner') || '. Approve only if it is really them.', '/');
  return v_id;
end $$;

-- For the new phone, while it waits: 'waiting', 'done' or 'gone'.
create or replace function public.reclaim_status(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from reclaim_requests where id = p_id and new_user = auth.uid()) then 'waiting'
    else 'gone' end;
$$;

-- Requests the signed-in rider can approve, for the bike.
create or replace function public.pending_reclaims(p_group uuid)
returns table (id uuid, old_user uuid, name text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_group);
  return query
    select r.id, r.old_user, p.display_name, r.created_at
    from reclaim_requests r join profiles p on p.id = r.old_user
    where r.group_id = p_group and r.old_user <> auth.uid() and r.new_user <> auth.uid()
      and r.created_at > now() - interval '7 days'
    order by r.created_at desc;
end $$;

create or replace function public.answer_reclaim(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r reclaim_requests;
begin
  select * into r from reclaim_requests where id = p_id for update;
  if not found then raise exception 'NOTHING_TO_APPROVE'; end if;
  perform assert_member(r.group_id);
  if auth.uid() in (r.old_user, r.new_user) then raise exception 'NOTHING_TO_APPROVE'; end if;
  if p_approve then
    perform private.merge_user(r.old_user, r.new_user);
  else
    delete from reclaim_requests where id = p_id;
  end if;
end $$;

-- ---------------------------------------------------------------- grants

revoke execute on function
  private.recovery_hash(text), private.merge_user(uuid, uuid),
  public.make_recovery_code(), public.has_recovery_code(), public.recover_account(text),
  public.bike_riders_for_code(text), public.request_reclaim(text, uuid), public.reclaim_status(uuid),
  public.pending_reclaims(uuid), public.answer_reclaim(uuid, boolean)
from public, anon, authenticated;

grant execute on function
  public.make_recovery_code(), public.has_recovery_code(), public.recover_account(text),
  public.bike_riders_for_code(text), public.request_reclaim(text, uuid), public.reclaim_status(uuid),
  public.pending_reclaims(uuid), public.answer_reclaim(uuid, boolean)
to authenticated;

-- SplitRide: tell the partner when a ride starts and ends, and let riders
-- save a UPI ID so the other one can settle up in their UPI app.
--
-- The UPI ID is readable by the riders of the same bike only (profiles RLS),
-- because the partner needs it to pay. It is checked on the server.

alter table public.profiles add column if not exists upi_id text;
alter table public.profiles drop constraint if exists profiles_upi_id_check;
alter table public.profiles add constraint profiles_upi_id_check
  check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,32}$');

create or replace function public.set_upi_id(p_upi text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := nullif(lower(trim(coalesce(p_upi, ''))), '');
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  if v is not null and v !~ '^[a-z0-9._-]{2,64}@[a-z][a-z0-9.-]{1,32}$' then raise exception 'BAD_UPI'; end if;
  update profiles set upi_id = v where id = auth.uid();
end $$;

revoke execute on function public.set_upi_id(text) from public, anon;
grant execute on function public.set_upi_id(text) to authenticated;

-- Ride pushes: the partner hears when a ride starts and when it ends.
create or replace function public.trg_push_rides()
returns trigger language plpgsql security definer set search_path = public as $$
declare who text; finished boolean; day text; mate uuid; mins int;
begin
  select display_name into who from profiles where id = coalesce(auth.uid(), new.started_by);
  who := coalesce(who, 'Your partner');
  finished := new.status = 'completed' and (tg_op = 'INSERT' or old.status <> 'completed');
  day := to_char(new.started_at at time zone 'Asia/Kolkata', 'FMDD Mon');

  if tg_op = 'INSERT' and new.status = 'active' then
    perform push_others(new.group_id, new.started_by,
      case when cardinality(new.rider_ids) = 2 then 'Ride started · together' else who || ' started a ride' end,
      case when cardinality(new.rider_ids) = 2 then 'You and ' || who || ' are on the bike. Split 50/50.'
           else 'The bike is out. You will hear when the ride ends.' end, '/');
  elsif new.status = 'completed' and new.pending_for is not null
     and (tg_op = 'INSERT' or old.pending_for is distinct from new.pending_for) then
    perform enqueue_push(new.pending_for, who || ' added a ride with you',
      round(new.distance_km, 1)::text || ' km on ' || day || '. Tap to approve or object.', '/ride/' || new.id);
  elsif finished and tg_op = 'UPDATE' and cardinality(new.rider_ids) = 2 then
    select x into mate from unnest(new.rider_ids) x where x <> new.started_by limit 1;
    perform enqueue_push(mate, 'Ride saved · together',
      round(new.distance_km, 1)::text || ' km with ' || who || ' · split 50/50', '/ride/' || new.id);
  elsif finished and tg_op = 'UPDATE' then
    mins := greatest(1, round(extract(epoch from (new.ended_at - new.started_at)) / 60));
    perform push_others(new.group_id, new.started_by, who || ' finished a ride',
      round(new.distance_km, 1)::text || ' km in ' ||
        case when mins >= 60 then (mins / 60)::text || ' h ' || (mins % 60)::text || ' min' else mins::text || ' min' end
        || '. The bike is free.', '/ride/' || new.id);
  end if;

  if new.status = 'completed' and (finished or old.distance_km is distinct from new.distance_km
                                   or old.ended_at is distinct from new.ended_at) then
    perform check_low_fuel(new.group_id);
  end if;
  return null;
exception when others then
  raise warning 'ride push skipped: %', sqlerrm;
  return null;
end $$;

-- SplitRide: where the bike is parked, profile photos, and two take-backs.
--
--   * UPI IDs are removed: settling up stays outside the app.
--   * A solo ride no longer tells the partner it started or ended. Your own
--     ride notifies only you (on the phone); rides taken together still
--     notify both, as before.
--   * Parking: the bike's last spot, saved when a ride ends or by hand, with
--     an optional note ("basement B2"). It is the shared bike's spot, seen by
--     both riders; it is never a rider's live location.
--   * Profile photo: optional, stored in the private bucket under the bike's
--     avatars folder, readable by the riders of that bike only.

-- ---------------------------------------------------------------- UPI out

drop function if exists public.set_upi_id(text);
alter table public.profiles drop constraint if exists profiles_upi_id_check;
alter table public.profiles drop column if exists upi_id;

-- ---------------------------------------------------------------- ride pushes (as in migration 7)

create or replace function public.trg_push_rides()
returns trigger language plpgsql security definer set search_path = public as $$
declare who text; finished boolean; day text; mate uuid;
begin
  select display_name into who from profiles where id = coalesce(auth.uid(), new.started_by);
  who := coalesce(who, 'Your partner');
  finished := new.status = 'completed' and (tg_op = 'INSERT' or old.status <> 'completed');
  day := to_char(new.started_at at time zone 'Asia/Kolkata', 'FMDD Mon');

  if new.status = 'completed' and new.pending_for is not null
     and (tg_op = 'INSERT' or old.pending_for is distinct from new.pending_for) then
    perform enqueue_push(new.pending_for, who || ' added a ride with you',
      round(new.distance_km, 1)::text || ' km on ' || day || '. Tap to approve or object.', '/ride/' || new.id);
  elsif finished and tg_op = 'UPDATE' and cardinality(new.rider_ids) = 2 then
    select x into mate from unnest(new.rider_ids) x where x <> new.started_by limit 1;
    perform enqueue_push(mate, 'Ride saved · together',
      round(new.distance_km, 1)::text || ' km with ' || who || ' · split 50/50', '/ride/' || new.id);
  end if;

  if new.status = 'completed' and (finished or old.distance_km is distinct from new.distance_km
                                   or old.ended_at is distinct from new.ended_at) then
    perform check_low_fuel(new.group_id);
  end if;
  return null;
exception when others then
  raise warning 'ride push skipped: %', sqlerrm;
  return null;
end $$;

-- ---------------------------------------------------------------- parking

create table if not exists public.parking (
  group_id  uuid primary key references public.bike_groups (id) on delete cascade,
  lat       double precision not null check (lat between -90 and 90),
  lng       double precision not null check (lng between -180 and 180),
  note      text check (char_length(note) <= 60),
  parked_by uuid references public.profiles (id) on delete set null,
  parked_at timestamptz not null default now()
);
alter table public.parking enable row level security;
drop policy if exists parking_read on public.parking;
create policy parking_read on public.parking for select using (
  exists (select 1 from public.group_members m where m.group_id = parking.group_id and m.user_id = auth.uid()));
revoke all on public.parking from anon, authenticated;
grant select on public.parking to authenticated;

-- Saves the bike's spot. A note is kept only when it is given again or the spot barely moved.
create or replace function public.set_parking(p_group uuid, p_lat double precision, p_lng double precision, p_note text default null)
returns public.parking language plpgsql security definer set search_path = public as $$
declare p parking; n text := nullif(left(trim(coalesce(p_note, '')), 60), '');
begin
  perform assert_member(p_group);
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'BAD_LOCATION';
  end if;
  insert into parking (group_id, lat, lng, note, parked_by, parked_at)
  values (p_group, p_lat, p_lng, n, auth.uid(), now())
  on conflict (group_id) do update set
    note = case
      when p_note is not null then n
      when abs(parking.lat - excluded.lat) < 0.0005 and abs(parking.lng - excluded.lng) < 0.0005 then parking.note
      else null end,
    lat = excluded.lat, lng = excluded.lng, parked_by = excluded.parked_by, parked_at = now()
  returning * into p;
  return p;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.parking;
exception when duplicate_object or undefined_object then null; end $$;

-- ---------------------------------------------------------------- profile photo

alter table public.profiles add column if not exists avatar_path text;

create or replace function public.can_use_file(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare parts text[] := string_to_array(coalesce(p_name, ''), '/'); g uuid;
begin
  if auth.uid() is null or cardinality(parts) < 3 then return false; end if;
  begin g := parts[1]::uuid; exception when others then return false; end;
  if not exists (select 1 from group_members where group_id = g and user_id = auth.uid()) then return false; end if;
  if parts[2] in ('bills', 'docs', 'avatars') then return cardinality(parts) = 3 and parts[3] <> ''; end if;
  if parts[2] = 'private' then return cardinality(parts) = 4 and parts[3] = auth.uid()::text and parts[4] <> ''; end if;
  return false;
end $$;

-- Sets (or with null, removes) your photo. The file must be in your bike's avatars folder and named after you.
create or replace function public.set_avatar(p_path text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  if p_path is not null and (
       split_part(p_path, '/', 2) <> 'avatars'
       or split_part(p_path, '/', 3) not like auth.uid()::text || '-%'
       or not can_use_file(p_path)) then
    raise exception 'BAD_FILE';
  end if;
  update profiles set avatar_path = p_path where id = auth.uid();
end $$;

revoke execute on function public.set_parking(uuid, double precision, double precision, text), public.set_avatar(text) from public, anon;
grant execute on function public.set_parking(uuid, double precision, double precision, text), public.set_avatar(text) to authenticated;

-- SplitRide: delete your account from inside the app (Google Play requires it).
--
-- What goes:   your name and photo, your push tokens, your recovery code,
--              your private documents, your place on the bike, and the
--              sign-in itself. A bike you ride alone is deleted with all
--              its rides, refills and payments.
-- What stays:  on a bike shared with a partner, the shared history (rides,
--              refills, who paid what) stays so the partner's petrol split
--              stays correct. It shows you as "Former rider", with no name
--              or photo. The partner becomes the bike's owner.

create or replace function public.delete_my_account()
returns text language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g uuid; mate uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;

  for g in select group_id from group_members where user_id = me loop
    mate := null;
    select user_id into mate from group_members where group_id = g and user_id <> me limit 1;
    if mate is null then
      delete from bike_groups where id = g;
    else
      perform set_config('splitride.reason', 'Account deleted', true);
      update rides set status = 'discarded', ended_at = now(), updated_at = now() where group_id = g and status = 'active' and started_by = me;
      update bike_groups set created_by = mate where id = g and created_by = me;
      delete from group_members where group_id = g and user_id = me;
    end if;
  end loop;

  delete from documents where owner_id = me;
  delete from push_tokens where user_id = me;
  delete from private.recovery_codes where user_id = me;
  delete from private.recovery_attempts where user_id = me;
  delete from reclaim_requests where old_user = me or new_user = me;
  update profiles set display_name = 'Former rider', avatar_path = null where id = me;

  -- The sign-in goes too, unless shared history still points at this rider.
  begin
    delete from auth.users where id = me;
    return 'deleted';
  exception when others then
    return 'anonymised';
  end;
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Your own photos and private document files may be removed by you (and only those).
do $outer$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then return; end if;
  execute 'drop policy if exists splitride_delete_own on storage.objects';
  execute $p$create policy splitride_delete_own on storage.objects for delete to authenticated
           using (bucket_id = 'splitride' and public.can_use_file(name) and (
             (split_part(name, '/', 2) = 'avatars' and split_part(name, '/', 3) like auth.uid()::text || '-%')
             or (split_part(name, '/', 2) = 'private' and split_part(name, '/', 3) = auth.uid()::text)))$p$;
end
$outer$;
