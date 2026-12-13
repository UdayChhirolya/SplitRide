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
