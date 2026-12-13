-- Newer Supabase projects do not grant table access to API roles by default.
-- Reads are still filtered row-by-row by the RLS policies in the init migration.
grant usage on schema public to authenticated;
grant select on public.profiles, public.bike_groups, public.group_members, public.rides, public.ride_points,
  public.ride_edits, public.fuel_purchases, public.fuel_contributions, public.settlement_payments
  to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.push_tokens to authenticated;
revoke all on all tables in schema public from anon;
