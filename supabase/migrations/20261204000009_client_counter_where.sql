-- Supabase runs API requests with pg_safeupdate, which refuses an UPDATE with no WHERE clause,
-- even inside a trigger. The client counter is a single row (id = true); say so.
create or replace function client_assign_number() returns trigger
language plpgsql security definer set search_path = public as $$
declare k bigint;
begin
  update client_counter set last_value = last_value + 1 where id returning last_value into k;
  if k > 99999 then raise exception 'Client numbers have run past five digits'; end if;
  new.number := k::text;
  return new;
end $$;
