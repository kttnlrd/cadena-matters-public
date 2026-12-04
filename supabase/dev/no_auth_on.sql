-- DEV ONLY: run the prototype with no login.
-- With no signed-in user, the database treats the caller as the first active admin,
-- and every policy also applies to the anon role. All trust rules still apply.
-- Anyone holding the project URL and anon key can read and write: test data only.
-- Undo with no_auth_off.sql.

create or replace function current_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from staff where user_id = auth.uid() and active),
    (select id from staff where auth.uid() is null and active and role = 'admin' order by created_at limit 1))
$$;

create or replace function has_role(variadic roles staff_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where id = current_staff_id() and active and role = any(roles))
$$;

create or replace function current_staff() returns staff
language sql stable security definer set search_path = public as $$
  select * from staff where id = current_staff_id()
$$;
grant execute on function current_staff() to anon, authenticated;

do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('alter policy %I on %I to authenticated, anon', p.policyname, p.tablename);
  end loop;
end $$;

grant execute on function post_trust_transaction, reverse_trust_transaction, record_trust_reconciliation to anon;
