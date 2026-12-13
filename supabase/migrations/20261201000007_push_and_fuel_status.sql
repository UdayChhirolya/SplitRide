-- 7: real push notifications (Firebase Cloud Messaging) and the fuel left in
--    the tank, worked out on the server for the home screen widget and the
--    low-fuel push.
--
-- How a push is sent
--   A trigger calls enqueue_push(), which logs the message in
--   private.push_outbox and posts it to the "push" Edge Function with pg_net.
--   The function looks up the person's phone tokens and sends them through
--   FCM with a service account that lives only in the function's secrets.
--   The function URL and a shared secret live in private.push_config. The
--   secret is made by the database itself (never typed or stored in a file),
--   and the function checks it with push_secret_ok().
--
-- Who gets what
--   * petrol added, an expense added, an objection  -> the other rider
--   * a ride that needs your approval                -> you
--   * a ride taken together, recorded by the partner -> the passenger
--   * fuel below the bike's "low fuel" km            -> both, once per refill
--   Your own ride ending is shown by your own phone, which recorded it.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- phone tokens

-- The first schema had an unused push_tokens table that clients could write
-- directly (never used by the app). Replace it with one only the RPCs touch.
drop table if exists public.push_tokens;
create table public.push_tokens (
  token      text primary key check (char_length(token) between 20 and 4096),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  platform   text not null default 'android' check (platform in ('android', 'ios')),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
-- No policies: clients never read tokens. They are written through save_push_token.
revoke all on public.push_tokens from anon, authenticated;
-- The push Edge Function reads tokens and forgets dead ones with the service role.
grant select, delete on public.push_tokens to service_role;

create or replace function public.save_push_token(p_token text, p_platform text default 'android')
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if p_token is null or char_length(p_token) not between 20 and 4096 then raise exception 'BAD_TOKEN'; end if;
  if p_platform not in ('android', 'ios') then raise exception 'BAD_TOKEN'; end if;
  -- A phone that changed hands (or a reinstall) moves its token to the new user.
  insert into push_tokens (token, user_id, platform) values (p_token, me, p_platform)
  on conflict (token) do update set user_id = me, platform = excluded.platform, updated_at = now();
  -- Keep the 5 newest phones per person.
  delete from push_tokens where user_id = me and token in (
    select token from push_tokens where user_id = me order by updated_at desc offset 5);
end $$;

create or replace function public.drop_push_token(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from push_tokens where token = p_token and user_id = auth.uid();
$$;

-- ---------------------------------------------------------------- outbox

create table if not exists private.push_config (
  id     int primary key default 1 check (id = 1),
  url    text not null,
  secret text not null check (char_length(secret) >= 32)
);

create table if not exists private.push_outbox (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  title      text not null,
  body       text not null,
  url        text,
  created_at timestamptz not null default now()
);

create or replace function public.enqueue_push(u uuid, t text, b text, link text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cfg private.push_config; oid bigint;
begin
  if u is null or not exists (select 1 from push_tokens where user_id = u) then return; end if;
  delete from private.push_outbox where created_at < now() - interval '7 days';
  insert into private.push_outbox (user_id, title, body, url) values (u, left(t, 120), left(b, 240), link)
  returning id into oid;
  select * into cfg from private.push_config where id = 1;
  if not found or not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using cfg.url,
          jsonb_build_object('id', oid, 'user_id', u, 'title', left(t, 120), 'body', left(b, 240), 'url', link),
          jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', cfg.secret);
exception when others then
  -- A push must never stop the ride or refill from saving.
  raise warning 'push not queued: %', sqlerrm;
end $$;

-- The push function proves a call came from this database.
create or replace function public.push_secret_ok(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from private.push_config where id = 1 and secret = p);
$$;

-- Point pushes at the project's function, with a fresh random secret.
create or replace function public.set_push_url(p_url text)
returns void language sql security definer set search_path = public as $$
  insert into private.push_config (id, url, secret) values (1, p_url, replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
  on conflict (id) do update set url = excluded.url, secret = excluded.secret;
$$;

-- Everyone on the bike except u.
create or replace function public.push_others(g uuid, u uuid, t text, b text, link text default null)
returns void language plpgsql security definer set search_path = public as $$
declare m uuid;
begin
  for m in select user_id from group_members where group_id = g and user_id is distinct from u loop
    perform enqueue_push(m, t, b, link);
  end loop;
end $$;

create or replace function public.rupees(v numeric)
returns text language sql immutable as $$
  select '₹' || case when v = trunc(v) then trunc(v)::text else round(v, 2)::text end;
$$;

-- ---------------------------------------------------------------- fuel left

-- Litres estimated in the tank: refills add, finished rides use
-- distance ÷ mileage, never below empty. Same rules as the app.
create or replace function public.fuel_left(g uuid)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare e record; l numeric := 0; kpl numeric;
begin
  select km_per_litre into kpl from bike_groups where id = g;
  for e in
    select at, 0 as k, litres as v, id::text as tie from fuel_purchases where group_id = g and voided_at is null
    union all
    select ended_at, 1, distance_km / coalesce(nullif(km_per_litre, 0), kpl), 'c-' || id::text
    from rides where group_id = g and status = 'completed' and ended_at is not null
    order by 1, 2, 4
  loop
    if e.k = 0 then l := l + e.v; else l := greatest(0, l - coalesce(e.v, 0)); end if;
  end loop;
  return round(l, 3);
end $$;

-- For the widget: fuel and range of the caller's bike.
create or replace function public.fuel_status(p_group uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b bike_groups; l numeric;
begin
  perform assert_member(p_group);
  select * into b from bike_groups where id = p_group;
  l := fuel_left(p_group);
  return jsonb_build_object('bike', b.bike_name, 'litres', l, 'km', round(l * b.km_per_litre, 1),
    'low_km', b.low_fuel_km, 'tank', b.tank_capacity_l, 'at', now());
end $$;

create table if not exists private.low_fuel_sent (
  group_id    uuid primary key references public.bike_groups (id) on delete cascade,
  purchase_id uuid not null
);

-- Low fuel: both riders, once per refill.
create or replace function public.check_low_fuel(g uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b bike_groups; latest uuid; km numeric; m uuid;
begin
  select * into b from bike_groups where id = g;
  if not found then return; end if;
  select id into latest from fuel_purchases where group_id = g and voided_at is null order by at desc, id desc limit 1;
  if latest is null then return; end if;
  km := fuel_left(g) * b.km_per_litre;
  if km > b.low_fuel_km then return; end if;
  if exists (select 1 from private.low_fuel_sent where group_id = g and purchase_id = latest) then return; end if;
  insert into private.low_fuel_sent (group_id, purchase_id) values (g, latest)
  on conflict (group_id) do update set purchase_id = excluded.purchase_id;
  for m in select user_id from group_members where group_id = g loop
    perform enqueue_push(m, 'Low fuel',
      case when km < 0.5 then 'The tank of ' || b.bike_name || ' is about empty. Refill before the next ride.'
           else 'About ' || round(km)::text || ' km left on ' || b.bike_name || '. Refill soon.' end,
      '/fuel/add');
  end loop;
end $$;

-- ---------------------------------------------------------------- triggers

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

drop trigger if exists push_rides on public.rides;
create trigger push_rides after insert or update on public.rides
  for each row execute function public.trg_push_rides();

-- A refill changes what is left; a refill also re-arms the low fuel push.
create or replace function public.trg_push_fuel()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform check_low_fuel(new.group_id);
  return null;
exception when others then
  raise warning 'fuel push skipped: %', sqlerrm;
  return null;
end $$;

drop trigger if exists push_fuel on public.fuel_purchases;
create trigger push_fuel after insert or update on public.fuel_purchases
  for each row execute function public.trg_push_fuel();

-- The partner's changes, from the history.
create or replace function public.trg_push_activity()
returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb := coalesce(new.after, '{}'); cat text;
begin
  if new.kind = 'fuel_added' then
    perform push_others(new.group_id, new.actor, new.actor_name || ' added petrol',
      rupees((a ->> 'amount')::numeric) || ' · ' || round((a ->> 'litres')::numeric, 1)::text || ' L'
        || case when (a ->> 'full_tank')::boolean then ' · full tank' else '' end, '/fuel');
  elsif new.kind = 'expense_added' then
    cat := initcap(coalesce(a ->> 'category', 'other'));
    perform push_others(new.group_id, new.actor, new.actor_name || ' added an expense',
      cat || ' · ' || rupees((a ->> 'amount')::numeric)
        || case when a ->> 'split' = 'payer' then '' else ' · split 50/50' end, '/expenses');
  elsif new.kind = 'ride_flagged' and new.target_id is not null then
    perform push_others(new.group_id, new.actor, new.actor_name || ' objected to a ride',
      coalesce(new.reason, 'Open the ride to see why.'), '/ride/' || new.target_id);
  end if;
  return null;
exception when others then
  raise warning 'activity push skipped: %', sqlerrm;
  return null;
end $$;

drop trigger if exists push_activity on public.activity_log;
create trigger push_activity after insert on public.activity_log
  for each row execute function public.trg_push_activity();

-- ---------------------------------------------------------------- grants

-- Private tables are only touched by the functions above (their owner).
alter table private.push_config   enable row level security;
alter table private.push_outbox   enable row level security;
alter table private.low_fuel_sent enable row level security;

revoke execute on function
  public.save_push_token(text, text), public.drop_push_token(text),
  public.enqueue_push(uuid, text, text, text), public.push_others(uuid, uuid, text, text, text),
  public.rupees(numeric), public.fuel_left(uuid), public.fuel_status(uuid), public.check_low_fuel(uuid),
  public.trg_push_rides(), public.trg_push_fuel(), public.trg_push_activity(),
  public.push_secret_ok(text), public.set_push_url(text)
from public, anon, authenticated;
grant execute on function public.push_secret_ok(text) to service_role;

grant execute on function public.save_push_token(text, text), public.drop_push_token(text), public.fuel_status(uuid)
to authenticated;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;
