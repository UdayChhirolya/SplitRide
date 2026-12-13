-- SplitRide 1.14: live ride share (with a web viewer), joining split rides,
-- a friend riding the bike, ride purpose tags, bike problem notes, a care log
-- for km-based upkeep, and simplified route lines for the explore map.
--
-- Privacy rules kept here:
--   * a live share exists only for the sharer's own ACTIVE ride and stops
--     showing location the moment that ride ends, is stopped, or expires;
--   * the web viewer only ever reaches data through live_view(token);
--   * the viewer's own location is kept only while the share is live, and is
--     wiped when it stops.

-- ---------------------------------------------------------------- ride extras

alter table public.rides add column if not exists purpose text
  check (purpose in ('office', 'personal', 'errand', 'other'));
alter table public.rides add column if not exists guest_name text
  check (char_length(guest_name) between 1 and 30);
alter table public.rides add column if not exists guest_paid_at timestamptz;

-- A rider on the ride tags what it was for.
create or replace function public.set_ride_purpose(p_ride uuid, p_purpose text)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found or r.status = 'discarded' then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if not (auth.uid() = any (r.rider_ids)) then raise exception 'NOT_YOUR_RIDE'; end if;
  if p_purpose is not null and p_purpose not in ('office', 'personal', 'errand', 'other') then raise exception 'BAD_CATEGORY'; end if;
  update rides set purpose = p_purpose where id = p_ride returning * into r;
  return r;
end $$;

-- A friend borrowed the bike for this ride. The petrol stays on the rider who
-- lent it (nothing moves to the partner); the app shows what to collect.
create or replace function public.set_ride_guest(p_ride uuid, p_name text)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides; nm text := nullif(left(trim(coalesce(p_name, '')), 30), '');
begin
  select * into r from rides where id = p_ride for update;
  if not found or r.status <> 'completed' then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if not (auth.uid() = any (r.rider_ids)) then raise exception 'NOT_YOUR_RIDE'; end if;
  if p_name is not null and nm is null then raise exception 'BAD_NAME'; end if;
  update rides set guest_name = nm, guest_paid_at = case when nm is null then null else guest_paid_at end
  where id = p_ride returning * into r;
  return r;
end $$;

create or replace function public.set_guest_paid(p_ride uuid, p_paid boolean)
returns rides language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = p_ride for update;
  if not found or r.status <> 'completed' or r.guest_name is null then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if not (auth.uid() = any (r.rider_ids)) then raise exception 'NOT_YOUR_RIDE'; end if;
  update rides set guest_paid_at = case when p_paid then now() else null end where id = p_ride returning * into r;
  return r;
end $$;

-- ---------------------------------------------------------------- join two rides

-- A weak GPS signal or a long red light can cut one trip into two rides.
-- The rider who recorded both joins them: same riders, the second starting
-- at most 30 minutes after the first ended. Points move to the first ride;
-- the second is removed with the reason in the bike's history.
create or replace function public.merge_rides(p_first uuid, p_second uuid)
returns rides language plpgsql security definer set search_path = public as $$
declare a rides; b rides; km numeric; base int;
begin
  if p_first = p_second then raise exception 'BAD_MERGE_RIDES'; end if;
  select * into a from rides where id = p_first for update;
  select * into b from rides where id = p_second for update;
  if a.id is null or b.id is null then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(a.group_id);
  if a.group_id <> b.group_id or a.status <> 'completed' or b.status <> 'completed' then raise exception 'BAD_MERGE_RIDES'; end if;
  if a.started_by <> auth.uid() or b.started_by <> auth.uid() then raise exception 'NOT_YOUR_RIDE'; end if;
  if a.started_at > b.started_at then select * into a from rides where id = p_second; select * into b from rides where id = p_first; end if;
  if b.started_at < a.ended_at - interval '1 minute' or b.started_at - a.ended_at > interval '30 minutes' then raise exception 'BAD_MERGE_RIDES'; end if;
  if not (a.rider_ids @> b.rider_ids and b.rider_ids @> a.rider_ids) then raise exception 'BAD_MERGE_RIDES'; end if;
  if a.flagged_by is not null or b.flagged_by is not null then raise exception 'BAD_MERGE_RIDES'; end if;
  km := round(a.distance_km + b.distance_km, 3);
  if b.ended_at - a.started_at > interval '12 hours' or km > 500 then raise exception 'BAD_MERGE_RIDES'; end if;

  select coalesce(max(seq), -1) + 1 into base from ride_points where ride_id = a.id;
  update ride_points set ride_id = a.id, seq = seq + base where ride_id = b.id;

  perform set_reason('Joined into the ride before it');
  update rides set status = 'discarded', updated_at = now() where id = b.id;
  perform set_reason('Joined with the next ride (signal dropped)');
  update rides set ended_at = b.ended_at, distance_km = km, to_label = b.to_label,
    note = coalesce(a.note, b.note), purpose = coalesce(a.purpose, b.purpose),
    pending_for = approval_for(a.group_id, a.rider_ids, a.distance_km, a.rider_ids, km, a.pending_for),
    updated_at = now()
  where id = a.id returning * into a;
  perform set_reason('');
  return a;
end $$;

-- ---------------------------------------------------------------- live share

create table if not exists public.live_shares (
  token        text primary key,
  group_id     uuid not null references public.bike_groups (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  ride_id      uuid not null references public.rides (id) on delete cascade,
  dest_name    text check (char_length(dest_name) <= 60),
  dest_lat     double precision check (dest_lat between -90 and 90),
  dest_lng     double precision check (dest_lng between -180 and 180),
  viewer_name  text check (char_length(viewer_name) <= 30),
  viewer_lat   double precision check (viewer_lat between -90 and 90),
  viewer_lng   double precision check (viewer_lng between -180 and 180),
  viewer_at    timestamptz,
  reached_name text check (char_length(reached_name) <= 60),
  reached_at   timestamptz,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  stopped_at   timestamptz
);
create index if not exists live_shares_user_idx on public.live_shares (user_id, created_at desc);
alter table public.live_shares enable row level security;
drop policy if exists live_shares_own on public.live_shares;
create policy live_shares_own on public.live_shares for select using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.live_shares from anon, authenticated;
grant select on public.live_shares to authenticated;

-- Where the web viewer lives. Changeable without a new app.
create table if not exists private.app_config (key text primary key, value text not null);
insert into private.app_config (key, value) values ('live_url', 'https://splitride-live.netlify.app')
  on conflict (key) do nothing;
create or replace function public.live_share_url()
returns text language sql stable security definer set search_path = public as $$
  select value from private.app_config where key = 'live_url';
$$;

create or replace function public.start_live_share(
  p_ride uuid, p_dest_name text default null, p_dest_lat double precision default null, p_dest_lng double precision default null,
  p_hours int default 4)
returns live_shares language plpgsql security definer set search_path = public as $$
declare r rides; s live_shares; me uuid := auth.uid();
begin
  select * into r from rides where id = p_ride;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  perform assert_member(r.group_id);
  if r.started_by <> me then raise exception 'NOT_YOUR_RIDE'; end if;
  if r.status <> 'active' then raise exception 'RIDE_NOT_ACTIVE'; end if;
  if (p_dest_lat is null) <> (p_dest_lng is null) then raise exception 'BAD_LOCATION'; end if;
  -- One live link at a time, and no pile-up of old ones.
  update live_shares set stopped_at = now(), viewer_lat = null, viewer_lng = null
  where user_id = me and stopped_at is null;
  delete from live_shares where user_id = me and created_at < now() - interval '30 days';
  insert into live_shares (token, group_id, user_id, ride_id, dest_name, dest_lat, dest_lng, expires_at)
  values (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
          r.group_id, me, r.id, nullif(left(trim(p_dest_name), 60), ''), p_dest_lat, p_dest_lng,
          now() + make_interval(hours => greatest(1, least(coalesce(p_hours, 4), 8))))
  returning * into s;
  return s;
end $$;

create or replace function public.stop_live_share(p_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update live_shares set stopped_at = coalesce(stopped_at, now()), viewer_lat = null, viewer_lng = null, viewer_at = null
  where token = p_token and user_id = auth.uid();
end $$;

-- "Reached": shown on the viewer's page. Only the sharer, only their own link.
create or replace function public.live_share_reached(p_token text, p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update live_shares set reached_at = now(), reached_name = nullif(left(trim(p_name), 60), ''),
    stopped_at = coalesce(stopped_at, now()), viewer_lat = null, viewer_lng = null, viewer_at = null
  where token = p_token and user_id = auth.uid();
end $$;

-- What the web page sees. Location only while the ride is active.
create or replace function public.live_view(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s live_shares; r rides; nm text; bk text; pts jsonb; live boolean;
begin
  if p_token is null or char_length(p_token) <> 64 then return jsonb_build_object('status', 'gone'); end if;
  select * into s from live_shares where token = p_token;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  select * into r from rides where id = s.ride_id;
  select display_name into nm from profiles where id = s.user_id;
  select bike_name into bk from bike_groups where id = s.group_id;
  live := s.stopped_at is null and now() < s.expires_at and r.status = 'active';
  if not live then
    return jsonb_build_object('status', 'ended', 'name', coalesce(nm, 'Rider'), 'bike', bk,
      'reached', s.reached_name, 'reached_at', s.reached_at,
      'ended_at', coalesce(s.reached_at, r.ended_at, s.stopped_at, s.expires_at));
  end if;
  select coalesce(jsonb_agg(jsonb_build_array(round(p.lat::numeric, 6), round(p.lng::numeric, 6),
            round(coalesce(p.speed_ms, 0)::numeric, 1), (extract(epoch from p.recorded_at) * 1000)::bigint) order by p.seq), '[]')
    into pts
  from (select * from ride_points where ride_id = r.id order by seq desc limit 400) p;
  return jsonb_build_object('status', 'live', 'name', coalesce(nm, 'Rider'), 'bike', bk,
    'started_at', r.started_at, 'expires_at', s.expires_at, 'points', pts,
    'dest', case when s.dest_lat is null then null else jsonb_build_object('name', s.dest_name, 'lat', s.dest_lat, 'lng', s.dest_lng) end,
    'viewer', case when s.viewer_lat is null then null else jsonb_build_object('lat', s.viewer_lat, 'lng', s.viewer_lng, 'at', s.viewer_at) end);
end $$;

-- Meet-up: the person watching shares where they are, so both see the gap.
-- Only while the share is live; null clears it.
create or replace function public.live_viewer_ping(p_token text, p_lat double precision, p_lng double precision, p_name text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare s live_shares; r rides;
begin
  if p_token is null or char_length(p_token) <> 64 then return false; end if;
  if (p_lat is null) <> (p_lng is null) or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return false; end if;
  select * into s from live_shares where token = p_token for update;
  if not found then return false; end if;
  select * into r from rides where id = s.ride_id;
  if s.stopped_at is not null or now() >= s.expires_at or r.status <> 'active' then return false; end if;
  update live_shares set viewer_lat = p_lat, viewer_lng = p_lng,
    viewer_at = case when p_lat is null then null else now() end,
    viewer_name = coalesce(nullif(left(trim(p_name), 30), ''), viewer_name)
  where token = p_token;
  return true;
end $$;

-- ---------------------------------------------------------------- bike notes

create table if not exists public.bike_notes (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  done_by    uuid references public.profiles (id) on delete set null
);
create index if not exists bike_notes_group_idx on public.bike_notes (group_id, created_at desc);
alter table public.bike_notes enable row level security;
drop policy if exists bike_notes_read on public.bike_notes;
create policy bike_notes_read on public.bike_notes for select using (public.is_member(group_id));
revoke insert, update, delete, truncate on public.bike_notes from anon, authenticated;
grant select on public.bike_notes to authenticated;

create or replace function public.add_bike_note(p_group uuid, p_body text)
returns bike_notes language plpgsql security definer set search_path = public as $$
declare n bike_notes; nm text; txt text := left(trim(coalesce(p_body, '')), 200);
begin
  perform assert_member(p_group);
  if txt = '' then raise exception 'BAD_NOTE'; end if;
  if (select count(*) from bike_notes where group_id = p_group and done_at is null) >= 50 then raise exception 'TOO_MANY'; end if;
  insert into bike_notes (group_id, body, created_by) values (p_group, txt, auth.uid()) returning * into n;
  select display_name into nm from profiles where id = auth.uid();
  perform push_others(p_group, auth.uid(), coalesce(nm, 'Your partner') || ' noted a bike problem', txt, '/notes');
  return n;
end $$;

create or replace function public.set_bike_note_done(p_id uuid, p_done boolean)
returns bike_notes language plpgsql security definer set search_path = public as $$
declare n bike_notes; nm text;
begin
  select * into n from bike_notes where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform assert_member(n.group_id);
  update bike_notes set done_at = case when p_done then now() end, done_by = case when p_done then auth.uid() end
  where id = p_id returning * into n;
  if p_done and n.created_by is distinct from auth.uid() then
    select display_name into nm from profiles where id = auth.uid();
    perform enqueue_push(n.created_by, coalesce(nm, 'Your partner') || ' fixed it', n.body, '/notes');
  end if;
  return n;
end $$;

create or replace function public.delete_bike_note(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n bike_notes;
begin
  select * into n from bike_notes where id = p_id;
  if not found then return; end if;
  perform assert_member(n.group_id);
  if n.created_by is distinct from auth.uid() then raise exception 'NOT_YOUR_NOTE'; end if;
  delete from bike_notes where id = p_id;
end $$;

-- ---------------------------------------------------------------- care log

-- When a piece of upkeep was last done (chain oiled, oil changed...). Km since
-- is worked out from the bike's rides; intervals live in the app.
create table if not exists public.care_log (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  item       text not null check (item ~ '^[a-z_]{2,24}$'),
  done_at    timestamptz not null default now(),
  done_by    uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists care_log_group_idx on public.care_log (group_id, item, done_at desc);
alter table public.care_log enable row level security;
drop policy if exists care_log_read on public.care_log;
create policy care_log_read on public.care_log for select using (public.is_member(group_id));
revoke insert, update, delete, truncate on public.care_log from anon, authenticated;
grant select on public.care_log to authenticated;

create or replace function public.log_care(p_group uuid, p_item text, p_at timestamptz default null)
returns care_log language plpgsql security definer set search_path = public as $$
declare c care_log; at timestamptz := coalesce(p_at, now());
begin
  perform assert_member(p_group);
  if p_item is null or p_item !~ '^[a-z_]{2,24}$' then raise exception 'BAD_CATEGORY'; end if;
  if at > now() + interval '5 minutes' or at < now() - interval '400 days' then raise exception 'BAD_TIME'; end if;
  insert into care_log (group_id, item, done_at, done_by) values (p_group, p_item, at, auth.uid()) returning * into c;
  delete from care_log where group_id = p_group and item = p_item
    and id not in (select id from care_log where group_id = p_group and item = p_item order by done_at desc limit 20);
  return c;
end $$;

create or replace function public.delete_care(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c care_log;
begin
  select * into c from care_log where id = p_id;
  if not found then return; end if;
  perform assert_member(c.group_id);
  if c.done_by is distinct from auth.uid() then raise exception 'NOT_YOUR_NOTE'; end if;
  delete from care_log where id = p_id;
end $$;

-- ---------------------------------------------------------------- explore lines

-- Your finished rides on this bike as light lines (about one point per 40 m,
-- at most 160 a ride), for the explore map. Newest first, 150 rides a call.
create or replace function public.my_ride_lines(p_group uuid, p_before timestamptz default null)
returns table (ride_id uuid, started_at timestamptz, pts jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_group);
  return query
  select r.id, r.started_at,
    (select coalesce(jsonb_agg(jsonb_build_array(round(q.lat::numeric, 5), round(q.lng::numeric, 5)) order by q.seq), '[]')
       from (select p.seq, p.lat, p.lng, p.accuracy_m,
                    row_number() over (order by p.seq) rn, count(*) over () n
               from ride_points p where p.ride_id = r.id and coalesce(p.accuracy_m, 0) <= 40) q
      where q.rn = 1 or q.rn = q.n or q.rn % greatest(1, ceil(q.n / 160.0)::int) = 0)
  from rides r
  where r.group_id = p_group and r.status = 'completed' and auth.uid() = any (r.rider_ids)
    and (p_before is null or r.started_at < p_before)
  order by r.started_at desc
  limit 150;
end $$;

-- ---------------------------------------------------------------- grants

do $$
declare f text;
begin
  foreach f in array array[
    'public.set_ride_purpose(uuid, text)', 'public.set_ride_guest(uuid, text)', 'public.set_guest_paid(uuid, boolean)',
    'public.merge_rides(uuid, uuid)', 'public.live_share_url()',
    'public.start_live_share(uuid, text, double precision, double precision, int)', 'public.stop_live_share(text)',
    'public.live_share_reached(text, text)', 'public.add_bike_note(uuid, text)', 'public.set_bike_note_done(uuid, boolean)',
    'public.delete_bike_note(uuid)', 'public.log_care(uuid, text, timestamptz)', 'public.delete_care(uuid)',
    'public.my_ride_lines(uuid, timestamptz)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  -- The web viewer has no account: only these two, and only with the link's token.
  foreach f in array array['public.live_view(text)', 'public.live_viewer_ping(text, double precision, double precision, text)'] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin execute 'alter publication supabase_realtime add table public.bike_notes'; exception when others then null; end;
    begin execute 'alter publication supabase_realtime add table public.care_log'; exception when others then null; end;
    begin execute 'alter publication supabase_realtime add table public.live_shares'; exception when others then null; end;
  end if;
end $$;
