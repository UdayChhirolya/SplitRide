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
