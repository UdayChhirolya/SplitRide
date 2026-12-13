-- SplitRide: more than one bike per rider.
--
-- A rider can already be on several bikes (one per invite code). The app
-- records rides on the bike picked as "current". When the rider took another
-- bike and forgot to switch, they move the finished ride to the right bike.
--
-- Rules, all checked here:
--   * only the rider who recorded the ride moves it, only a finished ride;
--   * the rider must be on both bikes;
--   * the ride must fit the new bike's timeline (no overlap, sane distance);
--   * a ride together stays together only if the new bike has a partner;
--   * the new bike's mileage prices the ride;
--   * if it raises the new partner's share, they get to approve it.
-- Both bikes' change history records the move with the reason.

create or replace function public.move_ride(p_ride uuid, p_group uuid, p_reason text default null)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; g bike_groups; old_g bike_groups; mate uuid; riders uuid[]; why text;
begin
  select * into r from rides where id = p_ride for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  perform assert_member(p_group);
  if r.group_id = p_group then return r; end if;
  if r.status <> 'completed' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if r.started_by <> auth.uid() then raise exception 'NOT_YOUR_RIDE'; end if;

  select * into g from bike_groups where id = p_group for update;
  select * into old_g from bike_groups where id = r.group_id;
  perform check_ride_window(p_group, r.id, r.started_at, r.ended_at, r.distance_km);

  mate := partner_of(p_group, auth.uid());
  riders := case when cardinality(r.rider_ids) > 1 and mate is not null then array[auth.uid(), mate] else array[auth.uid()] end;
  why := coalesce(nullif(left(trim(p_reason), 120), ''), 'Moved to ' || g.bike_name);

  perform set_reason('Moved to ' || g.bike_name);
  perform log_activity(r.group_id, 'ride_deleted', r.id,
    jsonb_build_object('distance_km', r.distance_km, 'rider_ids', r.rider_ids, 'started_at', r.started_at, 'ended_at', r.ended_at, 'status', r.status), null);
  perform set_reason('Moved from ' || old_g.bike_name || ': ' || why);

  update rides set group_id = p_group, rider_ids = riders, km_per_litre = g.km_per_litre,
    pending_for = approval_for(p_group, array[]::uuid[], 0, riders, r.distance_km, null),
    approved_by = null, approved_at = null, partner_ok = false,
    flagged_by = null, flag_reason = null, flagged_at = null, updated_at = now()
  where id = p_ride returning * into r;

  perform log_activity(p_group, 'ride_added', r.id, null,
    jsonb_build_object('distance_km', r.distance_km, 'rider_ids', r.rider_ids, 'started_at', r.started_at, 'ended_at', r.ended_at));
  perform set_reason('');
  return r;
end $$;

revoke execute on function public.move_ride(uuid, uuid, text) from public, anon;
grant execute on function public.move_ride(uuid, uuid, text) to authenticated;
