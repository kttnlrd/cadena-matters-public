-- DEMO ONLY: open the whole app with no sign-in. Anyone with the project URL and anon key can read and write.
-- Use a separate, throwaway database with demo data, never the firm's.

-- 1. With no signed-in user the database treats the caller as the first active admin.
create or replace function current_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from staff where user_id = auth.uid() and active),
    (select id from staff where auth.uid() is null and active and role = 'admin' order by created_at limit 1))
$$;

-- 2. The anon role (no sign-in) gets exactly what a signed-in user gets: the same table, column and function
--    grants, and every row-level policy. All trust and billing rules still apply.
do $$
declare r record;
begin
  execute 'revoke all on all tables in schema public from anon';
  for r in select distinct table_name, privilege_type from information_schema.role_table_grants
           where grantee = 'authenticated' and table_schema = 'public' loop
    execute format('grant %s on public.%I to anon', r.privilege_type, r.table_name);
  end loop;
  for r in select distinct table_name, column_name, privilege_type from information_schema.column_privileges
           where grantee = 'authenticated' and table_schema = 'public' loop
    execute format('grant %s (%I) on public.%I to anon', r.privilege_type, r.column_name, r.table_name);
  end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute') loop
    execute format('grant execute on function %s to anon', r.sig);
  end loop;
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('alter policy %I on public.%I to authenticated, anon', r.policyname, r.tablename);
  end loop;
end $$;
grant usage on all sequences in schema public to anon;
