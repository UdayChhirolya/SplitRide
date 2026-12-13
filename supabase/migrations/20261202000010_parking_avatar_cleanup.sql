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
