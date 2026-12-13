-- SplitRide 1.16: auto live share.
--
-- A rider makes a permanent "live link" for one person (say, the person who
-- worries when they ride). They send it once. From then on, every ride that
-- rider starts is shown on that link by itself, with no tap needed:
--   * location is shown ONLY while one of the rider's own rides is active;
--   * between rides the page just says "not riding right now";
--   * the rider can pause a link (nothing is shared) or delete it for good;
--   * the person watching can still share where they are to meet up, wiped
--     when that ride's share stops.

create table if not exists public.live_links (
  token      text primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 30),
  paused     boolean not null default false,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists live_links_user_idx on public.live_links (user_id, created_at desc);
alter table public.live_links enable row level security;
drop policy if exists live_links_own on public.live_links;
create policy live_links_own on public.live_links for select using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.live_links from anon, authenticated;
grant select on public.live_links to authenticated;

alter table public.live_shares add column if not exists link_token text references public.live_links (token) on delete cascade;
create index if not exists live_shares_link_idx on public.live_shares (link_token, created_at desc);

create or replace function public.add_live_link(p_name text)
returns live_links language plpgsql security definer set search_path = public as $$
declare l live_links; nm text := left(trim(coalesce(p_name, '')), 30); me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if nm = '' then raise exception 'BAD_NAME'; end if;
  if (select count(*) from live_links where user_id = me and revoked_at is null) >= 5 then raise exception 'TOO_MANY'; end if;
  insert into live_links (token, user_id, name)
  values (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), me, nm)
  returning * into l;
  -- Already riding? Start showing this ride straight away.
  insert into live_shares (token, group_id, user_id, ride_id, expires_at, link_token)
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), r.group_id, me, r.id, now() + interval '8 hours', l.token
  from rides r where r.started_by = me and r.status = 'active';
  return l;
end $$;

create or replace function public.set_live_link_paused(p_token text, p_paused boolean)
returns live_links language plpgsql security definer set search_path = public as $$
declare l live_links;
begin
  update live_links set paused = coalesce(p_paused, false)
  where token = p_token and user_id = auth.uid() and revoked_at is null returning * into l;
  if l.token is null then raise exception 'NOT_FOUND'; end if;
  if l.paused then
    update live_shares set stopped_at = coalesce(stopped_at, now()), viewer_lat = null, viewer_lng = null, viewer_at = null
    where link_token = p_token and stopped_at is null;
  else
    insert into live_shares (token, group_id, user_id, ride_id, expires_at, link_token)
    select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), r.group_id, l.user_id, r.id, now() + interval '8 hours', l.token
    from rides r where r.started_by = l.user_id and r.status = 'active'
      and not exists (select 1 from live_shares s where s.link_token = l.token and s.ride_id = r.id and s.stopped_at is null);
  end if;
  return l;
end $$;

create or replace function public.revoke_live_link(p_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update live_links set revoked_at = coalesce(revoked_at, now()) where token = p_token and user_id = auth.uid();
  update live_shares set stopped_at = coalesce(stopped_at, now()), viewer_lat = null, viewer_lng = null, viewer_at = null
  where link_token = p_token and user_id = auth.uid();
end $$;

-- Stop showing THIS ride on the auto links (the links stay for next time).
create or replace function public.stop_ride_auto_share(p_ride uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update live_shares set stopped_at = coalesce(stopped_at, now()), viewer_lat = null, viewer_lng = null, viewer_at = null
  where ride_id = p_ride and user_id = auth.uid() and link_token is not null;
end $$;

-- "Reached": every share of this ride (auto or not) shows where it ended.
create or replace function public.live_ride_reached(p_ride uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update live_shares set reached_at = coalesce(reached_at, now()), reached_name = coalesce(reached_name, nullif(left(trim(p_name), 60), '')),
    stopped_at = coalesce(stopped_at, now()), viewer_lat = null, viewer_lng = null, viewer_at = null
  where ride_id = p_ride and user_id = auth.uid();
end $$;

-- A ride starts (or syncs from offline): show it on the rider's live links.
create or replace function private.auto_live_share() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    insert into live_shares (token, group_id, user_id, ride_id, expires_at, link_token)
    select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), new.group_id, new.started_by, new.id, now() + interval '8 hours', l.token
    from live_links l where l.user_id = new.started_by and l.revoked_at is null and not l.paused;
  end if;
  return null;
end $$;
drop trigger if exists trg_auto_live_share on public.rides;
create trigger trg_auto_live_share after insert or update of status on public.rides
  for each row execute function private.auto_live_share();

-- A one-off share stops other one-off shares only; auto shares carry on.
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
  update live_shares set stopped_at = now(), viewer_lat = null, viewer_lng = null
  where user_id = me and stopped_at is null and link_token is null;
  delete from live_shares where user_id = me and created_at < now() - interval '30 days';
  insert into live_shares (token, group_id, user_id, ride_id, dest_name, dest_lat, dest_lng, expires_at)
  values (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
          r.group_id, me, r.id, nullif(left(trim(p_dest_name), 60), ''), p_dest_lat, p_dest_lng,
          now() + make_interval(hours => greatest(1, least(coalesce(p_hours, 4), 8))))
  returning * into s;
  return s;
end $$;

create or replace function public.live_view(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s live_shares; l live_links; r rides; nm text; bk text; pts jsonb; live boolean; ended_at timestamptz;
begin
  if p_token is null or char_length(p_token) <> 64 then return jsonb_build_object('status', 'gone'); end if;
  -- The page holds a one-off share's token, or a live link's (then: its newest share).
  select * into s from live_shares where token = p_token and link_token is null;
  if not found then
    select * into l from live_links where token = p_token;
    if found then select * into s from live_shares where link_token = p_token order by created_at desc limit 1; end if;
  end if;
  if l.token is not null and l.revoked_at is not null then return jsonb_build_object('status', 'gone'); end if;
  if s.token is null and l.token is null then return jsonb_build_object('status', 'gone'); end if;
  select display_name into nm from profiles where id = coalesce(l.user_id, s.user_id);
  if s.token is not null then
    select * into r from rides where id = s.ride_id;
    select bike_name into bk from bike_groups where id = s.group_id;
  end if;
  live := coalesce(s.token is not null and s.stopped_at is null and now() < s.expires_at and r.status = 'active', false);
  if not live then
    ended_at := coalesce(s.reached_at, r.ended_at, s.stopped_at, s.expires_at);
    if l.token is not null then
      return jsonb_build_object('status', 'idle', 'name', coalesce(nm, 'Rider'), 'bike', bk, 'paused', l.paused,
        'last', case when s.token is not null and ended_at > now() - interval '3 hours'
                     then jsonb_build_object('reached', s.reached_name, 'ended_at', ended_at) end);
    end if;
    return jsonb_build_object('status', 'ended', 'name', coalesce(nm, 'Rider'), 'bike', bk,
      'reached', s.reached_name, 'reached_at', s.reached_at, 'ended_at', ended_at);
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

create or replace function public.live_viewer_ping(p_token text, p_lat double precision, p_lng double precision, p_name text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare s live_shares; l live_links; r rides;
begin
  if p_token is null or char_length(p_token) <> 64 then return false; end if;
  if (p_lat is null) <> (p_lng is null) or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return false; end if;
  select * into s from live_shares where token = p_token and link_token is null;
  if not found then
    select * into l from live_links where token = p_token;
    if found then select * into s from live_shares where link_token = p_token order by created_at desc limit 1; end if;
  end if;
  if s.token is null or l.revoked_at is not null or l.paused then return false; end if;
  select * into r from rides where id = s.ride_id;
  if s.stopped_at is not null or now() >= s.expires_at or r.status <> 'active' then return false; end if;
  update live_shares set viewer_lat = p_lat, viewer_lng = p_lng,
    viewer_at = case when p_lat is null then null else now() end,
    viewer_name = coalesce(nullif(left(trim(p_name), 30), ''), viewer_name)
  where token = s.token;
  return true;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.add_live_link(text)', 'public.set_live_link_paused(text, boolean)', 'public.revoke_live_link(text)',
    'public.stop_ride_auto_share(uuid)', 'public.live_ride_reached(uuid, text)',
    'public.start_live_share(uuid, text, double precision, double precision, int)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.live_view(text)', 'public.live_viewer_ping(text, double precision, double precision, text)'] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
