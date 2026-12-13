-- SplitRide: get your account back after reinstalling the app.
--
-- Sign-in is anonymous, so deleting the app loses the sign-in. Two ways back:
--   1. A recovery code (Settings). Only its SHA-256 hash is stored. Entering it
--      on a fresh install moves everything from the old account to the new one.
--   2. Partner approval. Joining with the bike's invite code, the rider picks
--      "I already ride this bike" and their old name; the other rider approves.
-- Either way merge_user() moves every row that points at the old account to
-- the new one, in one transaction, without firing history or push triggers,
-- then deletes the old account. Errors use stable codes the app maps to text.

-- ---------------------------------------------------------------- tables

create table if not exists private.recovery_codes (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  code_hash  text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists private.recovery_attempts (
  user_id uuid not null,
  at      timestamptz not null default now()
);
create index if not exists recovery_attempts_idx on private.recovery_attempts (user_id, at);
alter table private.recovery_codes enable row level security;
alter table private.recovery_attempts enable row level security;

create table if not exists public.reclaim_requests (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.bike_groups (id) on delete cascade,
  old_user   uuid not null references public.profiles (id) on delete cascade,
  new_user   uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (group_id, old_user, new_user)
);
alter table public.reclaim_requests enable row level security;
revoke all on public.reclaim_requests from anon, authenticated;

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check check (kind in (
  'ride_added', 'ride_edited', 'ride_deleted', 'fuel_added', 'fuel_edited', 'fuel_deleted',
  'payment', 'member_joined', 'member_removed', 'bike_edited', 'service', 'code_changed',
  'ride_approved', 'ride_flagged', 'flag_cleared', 'ride_together', 'bill_added',
  'expense_added', 'expense_edited', 'expense_deleted', 'odometer_added', 'odometer_deleted',
  'document_saved', 'document_deleted', 'rider_restored'));

-- ---------------------------------------------------------------- merge

create or replace function private.recovery_hash(p text)
returns text language sql immutable as $$
  select encode(sha256(convert_to(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex');
$$;

-- Moves everything owned by p_old to p_new, then removes p_old.
create or replace function private.merge_user(p_old uuid, p_new uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record; nm text; g uuid;
begin
  if p_old is null or p_new is null or p_old = p_new then raise exception 'BAD_MERGE'; end if;
  select display_name into nm from profiles where id = p_old;

  -- Seats, codes and requests the new account made give way to the old ones.
  alter table group_members disable trigger user;
  delete from group_members where user_id = p_new
    and group_id in (select group_id from group_members where user_id = p_old);
  alter table group_members enable trigger user;
  delete from private.recovery_codes where user_id = p_new and exists (select 1 from private.recovery_codes where user_id = p_old);
  delete from reclaim_requests where old_user in (p_old, p_new) or new_user in (p_old, p_new);

  -- Every column that points at a profile.
  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass and cardinality(c.conkey) = 1
  loop
    execute format('alter table %s disable trigger user', r.tbl);
    execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_new, p_old;
    execute format('alter table %s enable trigger user', r.tbl);
  end loop;

  -- Lists of riders (rides.rider_ids).
  for r in
    select format('%I.%I', table_schema, table_name) as tbl, column_name as col
    from information_schema.columns
    where table_schema = 'public' and udt_name = '_uuid'
      and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')
  loop
    execute format('alter table %s disable trigger user', r.tbl);
    execute format('update %s set %I = array_replace(%I, $2, $1) where $2 = any(%I)', r.tbl, r.col, r.col, r.col) using p_new, p_old;
    execute format('alter table %s enable trigger user', r.tbl);
  end loop;

  -- Keep the old name, then remove the old account.
  update profiles set display_name = coalesce(nm, display_name) where id = p_new;
  begin
    delete from auth.users where id = p_old;
  exception when others then
    delete from profiles where id = p_old;
  end;
  delete from profiles where id = p_old;

  for g in select group_id from group_members where user_id = p_new loop
    perform log_activity(g, 'rider_restored', p_new, null, jsonb_build_object('name', nm));
  end loop;
end $$;

-- ---------------------------------------------------------------- recovery code

-- A new code for the signed-in rider. The old one stops working.
create or replace function public.make_recovery_code()
returns text language plpgsql security definer set search_path = public as $$
declare raw text; code text;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  raw := upper(substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 16));
  code := substr(raw, 1, 4) || '-' || substr(raw, 5, 4) || '-' || substr(raw, 9, 4) || '-' || substr(raw, 13, 4);
  insert into private.recovery_codes (user_id, code_hash) values (auth.uid(), private.recovery_hash(code))
  on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now();
  return code;
end $$;

create or replace function public.has_recovery_code()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from private.recovery_codes where user_id = auth.uid());
$$;

-- Brings the old account to this phone. Returns {name} or {error}.
create or replace function public.recover_account(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); old uuid; nm text;
begin
  if me is null then return jsonb_build_object('error', 'NOT_SIGNED_IN'); end if;
  if (select count(*) from private.recovery_attempts where user_id = me and at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('error', 'TOO_MANY_TRIES');
  end if;
  select user_id into old from private.recovery_codes where code_hash = private.recovery_hash(p_code);
  if old is null then
    insert into private.recovery_attempts (user_id) values (me);
    return jsonb_build_object('error', 'BAD_RECOVERY_CODE');
  end if;
  if old = me then return jsonb_build_object('name', (select display_name from profiles where id = me)); end if;
  select display_name into nm from profiles where id = old;
  perform private.merge_user(old, me);
  return jsonb_build_object('name', nm);
end $$;

-- ---------------------------------------------------------------- partner approval

-- Riders on the bike with this invite code, so a returning rider can pick their name.
create or replace function public.bike_riders_for_code(p_code text)
returns table (user_id uuid, name text, is_owner boolean, bike_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  return query
    select m.user_id, p.display_name, g.created_by = m.user_id, g.bike_name
    from bike_groups g
    join group_members m on m.group_id = g.id
    join profiles p on p.id = m.user_id
    where g.invite_code = upper(trim(p_code)) and m.user_id <> auth.uid()
    order by m.joined_at;
end $$;

create or replace function public.request_reclaim(p_code text, p_old uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g bike_groups; v_id uuid; nm text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into g from bike_groups where invite_code = upper(trim(p_code));
  if not found then raise exception 'BAD_CODE'; end if;
  if p_old = me or not exists (select 1 from group_members where group_id = g.id and user_id = p_old) then
    raise exception 'NOT_MEMBER';
  end if;
  if not exists (select 1 from group_members where group_id = g.id and user_id not in (p_old, me)) then
    raise exception 'NO_ONE_TO_APPROVE';
  end if;
  insert into reclaim_requests (group_id, old_user, new_user) values (g.id, p_old, me)
  on conflict (group_id, old_user, new_user) do update set created_at = now()
  returning reclaim_requests.id into v_id;
  select display_name into nm from profiles where id = p_old;
  perform push_others(g.id, p_old, 'Restore ' || coalesce(nm, 'your partner') || '''s account?',
    'Someone reinstalled SplitRide and says they are ' || coalesce(nm, 'your partner') || '. Approve only if it is really them.', '/');
  return v_id;
end $$;

-- For the new phone, while it waits: 'waiting', 'done' or 'gone'.
create or replace function public.reclaim_status(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from reclaim_requests where id = p_id and new_user = auth.uid()) then 'waiting'
    else 'gone' end;
$$;

-- Requests the signed-in rider can approve, for the bike.
create or replace function public.pending_reclaims(p_group uuid)
returns table (id uuid, old_user uuid, name text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_member(p_group);
  return query
    select r.id, r.old_user, p.display_name, r.created_at
    from reclaim_requests r join profiles p on p.id = r.old_user
    where r.group_id = p_group and r.old_user <> auth.uid() and r.new_user <> auth.uid()
      and r.created_at > now() - interval '7 days'
    order by r.created_at desc;
end $$;

create or replace function public.answer_reclaim(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r reclaim_requests;
begin
  select * into r from reclaim_requests where id = p_id for update;
  if not found then raise exception 'NOTHING_TO_APPROVE'; end if;
  perform assert_member(r.group_id);
  if auth.uid() in (r.old_user, r.new_user) then raise exception 'NOTHING_TO_APPROVE'; end if;
  if p_approve then
    perform private.merge_user(r.old_user, r.new_user);
  else
    delete from reclaim_requests where id = p_id;
  end if;
end $$;

-- ---------------------------------------------------------------- grants

revoke execute on function
  private.recovery_hash(text), private.merge_user(uuid, uuid),
  public.make_recovery_code(), public.has_recovery_code(), public.recover_account(text),
  public.bike_riders_for_code(text), public.request_reclaim(text, uuid), public.reclaim_status(uuid),
  public.pending_reclaims(uuid), public.answer_reclaim(uuid, boolean)
from public, anon, authenticated;

grant execute on function
  public.make_recovery_code(), public.has_recovery_code(), public.recover_account(text),
  public.bike_riders_for_code(text), public.request_reclaim(text, uuid), public.reclaim_status(uuid),
  public.pending_reclaims(uuid), public.answer_reclaim(uuid, boolean)
to authenticated;
