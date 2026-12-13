-- SplitRide: delete your account from inside the app (Google Play requires it).
--
-- What goes:   your name and photo, your push tokens, your recovery code,
--              your private documents, your place on the bike, and the
--              sign-in itself. A bike you ride alone is deleted with all
--              its rides, refills and payments.
-- What stays:  on a bike shared with a partner, the shared history (rides,
--              refills, who paid what) stays so the partner's petrol split
--              stays correct. It shows you as "Former rider", with no name
--              or photo. The partner becomes the bike's owner.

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

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Your own photos and private document files may be removed by you (and only those).
do $outer$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then return; end if;
  execute 'drop policy if exists splitride_delete_own on storage.objects';
  execute $p$create policy splitride_delete_own on storage.objects for delete to authenticated
           using (bucket_id = 'splitride' and public.can_use_file(name) and (
             (split_part(name, '/', 2) = 'avatars' and split_part(name, '/', 3) like auth.uid()::text || '-%')
             or (split_part(name, '/', 2) = 'private' and split_part(name, '/', 3) = auth.uid()::text)))$p$;
end
$outer$;
