-- Restore login-only access (undoes no_auth_on.sql).

create or replace function current_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from staff where user_id = auth.uid() and active
$$;

create or replace function has_role(variadic roles staff_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where id = current_staff_id() and active and role = any(roles))
$$;

revoke execute on function current_staff() from anon;

do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('alter policy %I on %I to authenticated', p.policyname, p.tablename);
  end loop;
end $$;

revoke execute on function post_trust_transaction, reverse_trust_transaction, record_trust_reconciliation from anon;
