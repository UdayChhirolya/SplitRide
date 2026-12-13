-- SplitRide: admin panel, tester activity.
--
-- The panel needs one clear answer for the closed test: which rider opened
-- the app today, for how long, and when they last used it. Days follow India
-- time (Asia/Kolkata), so "today" starts at midnight IST, not UTC.
-- Only foreground time from app_sessions counts as "using the app"; rides
-- recorded in the background do not.

create or replace function private.ist_days(p_days integer)
returns table (day date, t0 timestamptz, t1 timestamptz) language sql stable as $$
  select d::date, (d::date)::timestamp at time zone 'Asia/Kolkata', (d::date + 1)::timestamp at time zone 'Asia/Kolkata'
  from generate_series((now() at time zone 'Asia/Kolkata')::date - (p_days - 1), (now() at time zone 'Asia/Kolkata')::date, interval '1 day') d;
$$;

-- One row per rider: last use, today's time, and seconds per day.
create or replace function public.admin_testers(p_days integer default 14)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb; n integer := least(greatest(coalesce(p_days, 14), 1), 60);
begin
  perform private.need_admin();
  with d as (select * from private.ist_days(n)),
  s as (select a.user_id, a.started_at, a.seconds, a.app_version from app_sessions a
        where a.started_at >= (select min(t0) from d)),
  per_day as (
    select r.r u, d.day, coalesce(sum(s.seconds), 0)::integer secs, count(s.started_at)::integer visits
    from private.riders() r cross join d
    left join s on s.user_id = r.r and s.started_at >= d.t0 and s.started_at < d.t1
    group by r.r, d.day),
  last_use as (select user_id, max(started_at + make_interval(secs => seconds)) t, count(*) visits_all,
                      sum(seconds) secs_all from app_sessions group by user_id),
  v as (select distinct on (user_id) user_id, app_version from app_sessions order by user_id, started_at desc)
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Kolkata')::date,
    'days', (select jsonb_agg(day order by day) from d),
    'users', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.display_name, 'joined', p.created_at,
        'last_used', lu.t, 'app_version', v.app_version,
        'visits_all', coalesce(lu.visits_all, 0), 'seconds_all', coalesce(lu.secs_all, 0),
        'today_seconds', (select secs from per_day x where x.u = p.id and x.day = (now() at time zone 'Asia/Kolkata')::date),
        'today_visits', (select visits from per_day x where x.u = p.id and x.day = (now() at time zone 'Asia/Kolkata')::date),
        'seconds', (select jsonb_agg(secs order by day) from per_day x where x.u = p.id),
        'visits', (select jsonb_agg(visits order by day) from per_day x where x.u = p.id),
        'bike', (select string_agg(g.bike_name, ', ') from group_members m join bike_groups g on g.id = m.group_id where m.user_id = p.id)
      ) order by lu.t desc nulls last, p.created_at desc)
      from profiles p join private.riders() r on r = p.id
      left join last_use lu on lu.user_id = p.id left join v on v.user_id = p.id), '[]')
  ) into res;
  return res;
end $$;

-- Whole-app numbers per India day, for the overview charts.
create or replace function public.admin_daily(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb; n integer := least(greatest(coalesce(p_days, 30), 1), 90);
begin
  perform private.need_admin();
  with d as (select * from private.ist_days(n)), r as (select id from private.riders() id)
  select jsonb_agg(jsonb_build_object(
      'day', d.day,
      'active', (select count(distinct a.user_id) from app_sessions a join r on r.id = a.user_id where a.started_at >= d.t0 and a.started_at < d.t1),
      'signups', (select count(*) from profiles p join r on r.id = p.id where p.created_at >= d.t0 and p.created_at < d.t1),
      'rides', (select count(*) from rides x where x.status = 'completed' and x.started_at >= d.t0 and x.started_at < d.t1),
      'km', (select coalesce(round(sum(x.distance_km), 1), 0) from rides x where x.status = 'completed' and x.started_at >= d.t0 and x.started_at < d.t1),
      'seconds', (select coalesce(sum(a.seconds), 0) from app_sessions a join r on r.id = a.user_id where a.started_at >= d.t0 and a.started_at < d.t1),
      'visits', (select count(*) from app_sessions a join r on r.id = a.user_id where a.started_at >= d.t0 and a.started_at < d.t1)
    ) order by d.day) into res from d;
  return res;
end $$;

-- One rider's app time and rides per India day, for the user page.
create or replace function public.admin_user_days(p_user uuid, p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb; n integer := least(greatest(coalesce(p_days, 30), 1), 90);
begin
  perform private.need_admin();
  with d as (select * from private.ist_days(n))
  select jsonb_agg(jsonb_build_object(
      'day', d.day,
      'seconds', (select coalesce(sum(a.seconds), 0) from app_sessions a where a.user_id = p_user and a.started_at >= d.t0 and a.started_at < d.t1),
      'visits', (select count(*) from app_sessions a where a.user_id = p_user and a.started_at >= d.t0 and a.started_at < d.t1),
      'rides', (select count(*) from rides x where p_user = any(x.rider_ids) and x.status = 'completed' and x.started_at >= d.t0 and x.started_at < d.t1),
      'km', (select coalesce(round(sum(x.distance_km), 1), 0) from rides x where p_user = any(x.rider_ids) and x.status = 'completed' and x.started_at >= d.t0 and x.started_at < d.t1)
    ) order by d.day) into res from d;
  return res;
end $$;

do $$
declare f text;
begin
  foreach f in array array['admin_testers(integer)', 'admin_daily(integer)', 'admin_user_days(uuid, integer)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on all functions in schema private from public, anon, authenticated;
