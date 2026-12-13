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
