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
