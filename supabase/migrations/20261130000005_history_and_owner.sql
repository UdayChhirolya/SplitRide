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
