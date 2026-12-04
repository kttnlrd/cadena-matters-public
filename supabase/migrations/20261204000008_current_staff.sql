-- The signed-in person's staff row (empty when the account has no active staff record).
-- Previously only defined by dev/no_auth_on.sql; the app needs it in normal login mode too.
create or replace function current_staff() returns staff
language sql stable security definer set search_path = public as $$
  select * from staff where id = current_staff_id()
$$;
revoke execute on function current_staff() from public, anon;
grant execute on function current_staff() to authenticated;
