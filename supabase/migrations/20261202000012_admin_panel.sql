-- SplitRide: admin panel and app-usage time.
--
-- 1. app_sessions: how long each rider keeps the app open (foreground time
--    only, no screens, no taps). Written by the app through log_app_sessions.
-- 2. private.admins: who may open the admin panel. An admin is a signed-in
--    email account whose id was added here by hand in the SQL editor. The
--    panel only calls the admin_* functions below; each one checks the
--    caller is an admin on the server, so the public key in the panel cannot
--    read anything by itself.
-- 3. private.admin_audit: every time an admin opens a rider's details or a
--    ride route, it is written down.

-- ---------------------------------------------------------------- usage time

create table if not exists public.app_sessions (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  started_at  timestamptz not null,
  seconds     integer not null check (seconds between 1 and 43200),
  app_version text check (char_length(app_version) <= 20),
  platform    text check (platform in ('android', 'ios', 'web')),
  created_at  timestamptz not null default now()
);
create index if not exists app_sessions_user_idx on public.app_sessions (user_id, started_at);
create index if not exists app_sessions_time_idx on public.app_sessions (started_at);
alter table public.app_sessions enable row level security;
revoke all on public.app_sessions from anon, authenticated;

-- The app sends finished foreground sessions in small batches. Bad or
-- repeated entries are skipped, never trusted.
create or replace function public.log_app_sessions(p jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s jsonb; st timestamptz; sec integer; n integer := 0;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 50 then raise exception 'BAD_SESSIONS'; end if;
  if (select count(*) from app_sessions where user_id = me and created_at > now() - interval '1 day') >= 500 then return 0; end if;
  for s in select value from jsonb_array_elements(p) loop
    begin
      st := (s ->> 'started_at')::timestamptz;
      sec := round((s ->> 'seconds')::numeric)::integer;
    exception when others then continue;
    end;
    if st is null or sec is null or sec < 1 then continue; end if;
    if st > now() + interval '5 minutes' or st < now() - interval '30 days' then continue; end if;
    sec := least(sec, 43200, greatest(1, extract(epoch from (now() + interval '5 minutes' - st))::integer));
    if exists (select 1 from app_sessions where user_id = me and started_at = st) then continue; end if;
    insert into app_sessions (user_id, started_at, seconds, app_version, platform)
    values (me, st, sec, left(s ->> 'app_version', 20),
            case when s ->> 'platform' in ('android', 'ios', 'web') then s ->> 'platform' end);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- admins

create table if not exists private.admins (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table private.admins enable row level security;

create table if not exists private.admin_audit (
  id     bigint generated always as identity primary key,
  admin  uuid not null,
  action text not null,
  target uuid,
  at     timestamptz not null default now()
);
alter table private.admin_audit enable row level security;

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from private.admins where user_id = auth.uid());
$$;

create or replace function private.need_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'NOT_ADMIN' using errcode = '42501'; end if;
end $$;

-- Riders only: admin sign-ins are not counted as users.
create or replace function private.riders()
returns setof uuid language sql stable security definer set search_path = public as $$
  select p.id from profiles p where not exists (select 1 from private.admins a where a.user_id = p.id);
$$;

-- Approximate database bytes each rider's rows take (row sizes, no indexes).
create or replace function private.bytes_by_user()
returns table (user_id uuid, bytes bigint) language sql stable security definer set search_path = public as $$
  select u, sum(b)::bigint from (
    select id u, pg_column_size(t.*) b from profiles t
    union all select started_by, pg_column_size(t.*) from rides t
    union all select r.started_by, pg_column_size(t.*) from ride_points t join rides r on r.id = t.ride_id
    union all select edited_by, pg_column_size(t.*) from ride_edits t
    union all select created_by, pg_column_size(t.*) from fuel_purchases t
    union all select user_id, pg_column_size(t.*) from fuel_contributions t
    union all select created_by, pg_column_size(t.*) from settlement_payments t
    union all select created_by, pg_column_size(t.*) from expenses t
    union all select created_by, pg_column_size(t.*) from odometer_readings t
    union all select created_by, pg_column_size(t.*) from documents t
    union all select created_by, pg_column_size(t.*) from places t
    union all select actor, pg_column_size(t.*) from activity_log t
    union all select user_id, pg_column_size(t.*) from push_tokens t
    union all select parked_by, pg_column_size(t.*) from parking t
    union all select user_id, pg_column_size(t.*) from app_sessions t
  ) x where u is not null group by u;
$$;

-- Files in the storage bucket: one row per file. Empty outside Supabase.
create or replace function private.bucket_files()
returns table (name text, bytes bigint, owner uuid, group_id uuid, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  return query execute $q$
    select o.name, coalesce((o.metadata ->> 'size')::bigint, 0),
           case when coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') ~ '^[0-9a-f-]{36}$'
                then coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner')::uuid end,
           case when split_part(o.name, '/', 1) ~ '^[0-9a-f-]{36}$' then split_part(o.name, '/', 1)::uuid end,
           o.created_at
    from storage.objects o where o.bucket_id = 'splitride'$q$;
end $$;

create or replace function private.last_seen(u uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select max(t) from (
    select max(started_at + make_interval(secs => seconds)) t from app_sessions where user_id = u
    union all select max(coalesce(ended_at, started_at)) from rides where u = any(rider_ids)
    union all select last_sign_in_at from auth.users where id = u
  ) x;
$$;

-- ---------------------------------------------------------------- admin reads

create or replace function public.admin_whoami()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  return jsonb_build_object('user_id', auth.uid(),
    'email', (select email from auth.users where id = auth.uid()),
    'is_admin', private.is_admin());
end $$;

create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb; db_bytes bigint; st_bytes bigint; st_files integer;
begin
  perform private.need_admin();
  select coalesce(sum(bytes), 0), count(*) into st_bytes, st_files from private.bucket_files();
  db_bytes := pg_database_size(current_database());
  with r as (select id from private.riders() id),
  active as (
    select user_id u, started_at t from app_sessions
    union all select x, started_at from rides, unnest(rider_ids) x
  )
  select jsonb_build_object(
    'users', (select count(*) from r),
    'users_anonymous', (select count(*) from r join auth.users a on a.id = r.id where coalesce(a.is_anonymous, true)),
    'new_1d', (select count(*) from profiles p join r on r.id = p.id where p.created_at > now() - interval '1 day'),
    'new_7d', (select count(*) from profiles p join r on r.id = p.id where p.created_at > now() - interval '7 days'),
    'new_30d', (select count(*) from profiles p join r on r.id = p.id where p.created_at > now() - interval '30 days'),
    'dau', (select count(distinct u) from active join r on r.id = u where t > now() - interval '1 day'),
    'wau', (select count(distinct u) from active join r on r.id = u where t > now() - interval '7 days'),
    'mau', (select count(distinct u) from active join r on r.id = u where t > now() - interval '30 days'),
    'bikes', (select count(*) from bike_groups),
    'bikes_shared', (select count(*) from bike_groups g where (select count(*) from group_members m where m.group_id = g.id) = 2),
    'rides', (select count(*) from rides where status = 'completed'),
    'rides_7d', (select count(*) from rides where status = 'completed' and started_at > now() - interval '7 days'),
    'rides_live', (select count(*) from rides where status = 'active'),
    'rides_auto', (select count(*) from rides where status = 'completed' and source = 'auto'),
    'km', (select coalesce(sum(distance_km), 0) from rides where status = 'completed'),
    'fuel_litres', (select coalesce(sum(litres), 0) from fuel_purchases where voided_at is null),
    'fuel_amount', (select coalesce(sum(amount), 0) from fuel_purchases where voided_at is null),
    'expense_amount', (select coalesce(sum(amount), 0) from expenses where voided_at is null),
    'app_seconds', (select coalesce(sum(seconds), 0) from app_sessions),
    'sessions', (select count(*) from app_sessions),
    'avg_session_seconds', (select coalesce(round(avg(seconds)), 0) from app_sessions),
    'push_users', (select count(distinct user_id) from push_tokens),
    'pending_approvals', (select count(*) from rides where pending_for is not null and status = 'completed'),
    'open_flags', (select count(*) from rides where flagged_at is not null),
    'db_bytes', db_bytes, 'db_limit', 524288000,
    'storage_bytes', st_bytes, 'storage_files', st_files, 'storage_limit', 1073741824,
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', v, 'users', n) order by n desc), '[]') from (
        select app_version v, count(*) n from (
          select distinct on (user_id) user_id, app_version from app_sessions order by user_id, started_at desc) l
        group by app_version) vv),
    'days', (select jsonb_agg(jsonb_build_object(
        'day', d::date,
        'signups', (select count(*) from profiles p join r on r.id = p.id where p.created_at >= d and p.created_at < d + interval '1 day'),
        'active', (select count(distinct u) from active join r on r.id = u where t >= d and t < d + interval '1 day'),
        'rides', (select count(*) from rides where status = 'completed' and started_at >= d and started_at < d + interval '1 day'),
        'minutes', (select coalesce(round(sum(seconds) / 60.0), 0) from app_sessions where started_at >= d and started_at < d + interval '1 day'))
        order by d)
      from generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d),
    'live', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'bike', g.bike_name, 'rider', p.display_name,
        'started_at', x.started_at, 'points', (select count(*) from ride_points where ride_id = x.id))), '[]')
      from rides x join bike_groups g on g.id = x.group_id join profiles p on p.id = x.started_by where x.status = 'active')
  ) into res;
  return res;
end $$;

create or replace function public.admin_users()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_admin();
  with b as (select * from private.bytes_by_user()),
  f as (select owner, count(*) files, sum(bytes) bytes from private.bucket_files() where owner is not null group by owner),
  s as (select user_id, count(*) n, sum(seconds) secs,
               sum(seconds) filter (where started_at > now() - interval '7 days') secs_7d
        from app_sessions group by user_id),
  v as (select distinct on (user_id) user_id, app_version, platform from app_sessions order by user_id, started_at desc),
  rd as (select x u, count(*) n, sum(distance_km) km from rides, unnest(rider_ids) x where status = 'completed' group by x),
  fu as (select paid_by u, sum(amount) amt from fuel_purchases where voided_at is null group by paid_by)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.display_name, 'joined', p.created_at,
      'anonymous', coalesce(a.is_anonymous, true), 'has_photo', p.avatar_path is not null,
      'last_seen', private.last_seen(p.id),
      'sessions', coalesce(s.n, 0), 'app_seconds', coalesce(s.secs, 0), 'app_seconds_7d', coalesce(s.secs_7d, 0),
      'app_version', v.app_version, 'platform', v.platform,
      'rides', coalesce(rd.n, 0), 'km', coalesce(rd.km, 0), 'fuel_paid', coalesce(fu.amt, 0),
      'db_bytes', coalesce(b.bytes, 0), 'file_bytes', coalesce(f.bytes, 0), 'files', coalesce(f.files, 0),
      'push', exists (select 1 from push_tokens t where t.user_id = p.id),
      'backup', exists (select 1 from private.recovery_codes c where c.user_id = p.id),
      'bikes', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.bike_name,
                  'owner', g.created_by = p.id,
                  'partner', (select pp.display_name from group_members m2 join profiles pp on pp.id = m2.user_id
                              where m2.group_id = g.id and m2.user_id <> p.id limit 1))), '[]')
                from group_members m join bike_groups g on g.id = m.group_id where m.user_id = p.id)
    ) order by p.created_at desc), '[]') into res
  from profiles p
  join private.riders() r on r = p.id
  left join auth.users a on a.id = p.id
  left join b on b.user_id = p.id left join f on f.owner = p.id
  left join s on s.user_id = p.id left join v on v.user_id = p.id
  left join rd on rd.u = p.id left join fu on fu.u = p.id;
  return res;
end $$;

create or replace function public.admin_user(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_admin();
  if not exists (select 1 from profiles where id = p_user) then raise exception 'NOT_FOUND'; end if;
  insert into private.admin_audit (admin, action, target) values (auth.uid(), 'view_user', p_user);
  select jsonb_build_object(
    'id', p.id, 'name', p.display_name, 'joined', p.created_at, 'last_seen', private.last_seen(p.id),
    'anonymous', coalesce(a.is_anonymous, true), 'last_sign_in', a.last_sign_in_at,
    'bikes', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.bike_name, 'plate', g.plate,
                'owner', g.created_by = p.id, 'joined', m.joined_at, 'km_per_litre', g.km_per_litre,
                'members', (select jsonb_agg(pp.display_name) from group_members m2 join profiles pp on pp.id = m2.user_id where m2.group_id = g.id))), '[]')
              from group_members m join bike_groups g on g.id = m.group_id where m.user_id = p.id),
    'usage_days', (select jsonb_agg(jsonb_build_object('day', d::date,
                    'minutes', (select coalesce(round(sum(seconds) / 60.0), 0) from app_sessions
                                where user_id = p.id and started_at >= d and started_at < d + interval '1 day'),
                    'sessions', (select count(*) from app_sessions
                                 where user_id = p.id and started_at >= d and started_at < d + interval '1 day')) order by d)
                   from generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d),
    'sessions', (select coalesce(jsonb_agg(jsonb_build_object('started_at', started_at, 'seconds', seconds,
                   'app_version', app_version, 'platform', platform) order by started_at desc), '[]')
                 from (select * from app_sessions where user_id = p.id order by started_at desc limit 50) z),
    'rides', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'bike', g.bike_name, 'started_at', x.started_at,
                'ended_at', x.ended_at, 'km', x.distance_km, 'status', x.status, 'source', x.source,
                'together', cardinality(x.rider_ids) = 2, 'from', x.from_label, 'to', x.to_label,
                'points', (select count(*) from ride_points where ride_id = x.id)) order by x.started_at desc), '[]')
              from (select * from rides where p.id = any(rider_ids) order by started_at desc limit 200) x
              join bike_groups g on g.id = x.group_id),
    'fuel', (select coalesce(jsonb_agg(jsonb_build_object('at', fp.at, 'litres', fp.litres, 'amount', fp.amount,
               'station', fp.station, 'bike', g.bike_name, 'voided', fp.voided_at is not null) order by fp.at desc), '[]')
             from (select * from fuel_purchases where paid_by = p.id order by at desc limit 100) fp
             join bike_groups g on g.id = fp.group_id),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'bytes', bytes, 'created_at', created_at)
                order by bytes desc), '[]') from private.bucket_files() where owner = p.id),
    'db_bytes', (select coalesce(bytes, 0) from private.bytes_by_user() where user_id = p.id),
    'activity', (select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'kind', l.kind, 'bike', g.bike_name,
                  'reason', l.reason) order by l.created_at desc), '[]')
                 from (select * from activity_log where actor = p.id order by created_at desc limit 100) l
                 join bike_groups g on g.id = l.group_id)
  ) into res
  from profiles p left join auth.users a on a.id = p.id where p.id = p_user;
  return res;
end $$;

create or replace function public.admin_rides(p_status text default null, p_limit integer default 300)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'bike', g.bike_name, 'rider', p.display_name, 'rider_id', x.started_by,
      'riders', (select jsonb_agg(pp.display_name) from unnest(x.rider_ids) u join profiles pp on pp.id = u),
      'started_at', x.started_at, 'ended_at', x.ended_at, 'km', x.distance_km, 'status', x.status,
      'source', x.source, 'from', x.from_label, 'to', x.to_label,
      'pending', x.pending_for is not null, 'flagged', x.flagged_at is not null,
      'points', (select count(*) from ride_points where ride_id = x.id)) order by x.started_at desc), '[]') into res
  from (select * from rides where p_status is null or status = p_status
        order by started_at desc limit least(greatest(coalesce(p_limit, 300), 1), 1000)) x
  join bike_groups g on g.id = x.group_id join profiles p on p.id = x.started_by;
  return res;
end $$;

create or replace function public.admin_ride(p_ride uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_admin();
  if not exists (select 1 from rides where id = p_ride) then raise exception 'NOT_FOUND'; end if;
  insert into private.admin_audit (admin, action, target) values (auth.uid(), 'view_ride', p_ride);
  select jsonb_build_object('id', x.id, 'bike', g.bike_name, 'rider', p.display_name, 'started_at', x.started_at,
    'ended_at', x.ended_at, 'km', x.distance_km, 'status', x.status, 'source', x.source,
    'from', x.from_label, 'to', x.to_label, 'note', x.note, 'flag_reason', x.flag_reason,
    'points', (select coalesce(jsonb_agg(jsonb_build_array(lat, lng, extract(epoch from recorded_at)::bigint, speed_ms) order by seq), '[]')
               from ride_points where ride_id = x.id)) into res
  from rides x join bike_groups g on g.id = x.group_id join profiles p on p.id = x.started_by where x.id = p_ride;
  return res;
end $$;

create or replace function public.admin_bikes()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_admin();
  with f as (select group_id, count(*) files, sum(bytes) bytes from private.bucket_files() where group_id is not null group by group_id)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', g.id, 'name', g.bike_name, 'plate', g.plate, 'created_at', g.created_at, 'km_per_litre', g.km_per_litre,
      'owner', (select display_name from profiles where id = g.created_by),
      'members', (select jsonb_agg(jsonb_build_object('id', pp.id, 'name', pp.display_name)) from group_members m join profiles pp on pp.id = m.user_id where m.group_id = g.id),
      'rides', (select count(*) from rides where group_id = g.id and status = 'completed'),
      'km', (select coalesce(sum(distance_km), 0) from rides where group_id = g.id and status = 'completed'),
      'last_ride', (select max(started_at) from rides where group_id = g.id),
      'fuel_litres', (select coalesce(sum(litres), 0) from fuel_purchases where group_id = g.id and voided_at is null),
      'fuel_amount', (select coalesce(sum(amount), 0) from fuel_purchases where group_id = g.id and voided_at is null),
      'expense_amount', (select coalesce(sum(amount), 0) from expenses where group_id = g.id and voided_at is null),
      'files', coalesce(f.files, 0), 'file_bytes', coalesce(f.bytes, 0)
    ) order by g.created_at desc), '[]') into res
  from bike_groups g left join f on f.group_id = g.id;
  return res;
end $$;

create or replace function public.admin_storage()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t record; tables jsonb := '[]'; n bigint;
begin
  perform private.need_admin();
  for t in
    select c.oid, n2.nspname || '.' || c.relname as name from pg_class c join pg_namespace n2 on n2.oid = c.relnamespace
    where c.relkind = 'r' and n2.nspname in ('public', 'private')
  loop
    execute format('select count(*) from %s', t.name) into n;
    tables := tables || jsonb_build_object('name', t.name, 'rows', n, 'bytes', pg_total_relation_size(t.oid));
  end loop;
  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()), 'db_limit', 524288000,
    'storage_limit', 1073741824,
    'tables', (select jsonb_agg(x order by (x ->> 'bytes')::bigint desc) from jsonb_array_elements(tables) x),
    'folders', (select coalesce(jsonb_agg(jsonb_build_object('kind', k, 'files', c, 'bytes', b) order by b desc), '[]') from (
        select case split_part(name, '/', 2) when 'avatars' then 'Profile photos' when 'private' then 'Private documents'
                    when 'bills' then 'Petrol bills' when 'docs' then 'Bike documents' else 'Other' end k,
               count(*) c, sum(bytes) b
        from private.bucket_files() group by 1) z),
    'top_files', (select coalesce(jsonb_agg(jsonb_build_object('name', f.name, 'bytes', f.bytes, 'created_at', f.created_at,
                    'owner', p.display_name, 'bike', g.bike_name) order by f.bytes desc), '[]')
                  from (select * from private.bucket_files() order by bytes desc limit 25) f
                  left join profiles p on p.id = f.owner left join bike_groups g on g.id = f.group_id),
    'top_users', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'db_bytes', u.db, 'file_bytes', u.fb,
                    'total', u.db + u.fb) order by u.db + u.fb desc), '[]') from (
        select p.id, p.display_name name, coalesce(b.bytes, 0) db,
               coalesce((select sum(bytes) from private.bucket_files() f where f.owner = p.id), 0)::bigint fb
        from profiles p join private.riders() r on r = p.id left join private.bytes_by_user() b on b.user_id = p.id
        order by 3 desc limit 25) u)
  );
end $$;

create or replace function public.admin_activity(p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_admin();
  select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'kind', l.kind, 'who', l.actor_name,
      'bike', g.bike_name, 'reason', l.reason) order by l.created_at desc), '[]') into res
  from (select * from activity_log order by created_at desc limit least(greatest(coalesce(p_limit, 200), 1), 1000)) l
  join bike_groups g on g.id = l.group_id;
  return res;
end $$;

create or replace function public.admin_audit_log()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform private.need_admin();
  select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'target', a.target,
      'admin', (select email from auth.users where id = a.admin)) order by a.at desc), '[]') into res
  from (select * from private.admin_audit order by at desc limit 200) a;
  return res;
end $$;

-- ---------------------------------------------------------------- grants

do $$
declare f text;
begin
  foreach f in array array['log_app_sessions(jsonb)', 'admin_whoami()', 'admin_overview()', 'admin_users()',
    'admin_user(uuid)', 'admin_rides(text, integer)', 'admin_ride(uuid)', 'admin_bikes()', 'admin_storage()',
    'admin_activity(integer)', 'admin_audit_log()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- delete account also removes usage time

create or replace function public.delete_my_account()
returns text language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g uuid; mate uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;

  for g in select group_id from group_members where user_id = me loop
    mate := null;
    select user_id into mate from group_members where group_id = g and user_id <> me limit 1;
    if mate is null then
      delete from bike_groups where id = g;
    else
      perform set_config('splitride.reason', 'Account deleted', true);
      update rides set status = 'discarded', ended_at = now(), updated_at = now() where group_id = g and status = 'active' and started_by = me;
      update bike_groups set created_by = mate where id = g and created_by = me;
      delete from group_members where group_id = g and user_id = me;
    end if;
  end loop;

  delete from documents where owner_id = me;
  delete from push_tokens where user_id = me;
  delete from app_sessions where user_id = me;
  delete from private.recovery_codes where user_id = me;
  delete from private.recovery_attempts where user_id = me;
  delete from reclaim_requests where old_user = me or new_user = me;
  update profiles set display_name = 'Former rider', avatar_path = null where id = me;

  -- The sign-in goes too, unless shared history still points at this rider.
  begin
    delete from auth.users where id = me;
    return 'deleted';
  exception when others then
    return 'anonymised';
  end;
end $$;

