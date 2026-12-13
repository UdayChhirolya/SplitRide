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
