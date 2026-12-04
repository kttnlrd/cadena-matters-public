-- Client numbers are plain five-digit strings from 10000, gapless, fixed once assigned.

create table client_counter (id boolean primary key default true check (id), last_value bigint not null);
alter table client_counter enable row level security;
revoke all on client_counter from anon, authenticated;

alter table clients alter column number drop default;
drop sequence client_no_seq;

with n as (select id, row_number() over (order by created_at, id) + 9999 as k from clients)
update clients c set number = n.k::text from n where n.id = c.id;
insert into client_counter (last_value) select greatest(9999, coalesce(max(number::bigint), 9999)) from clients;

create function client_assign_number() returns trigger
language plpgsql security definer set search_path = public as $$
declare k bigint;
begin
  update client_counter set last_value = last_value + 1 returning last_value into k;
  if k > 99999 then raise exception 'Client numbers have run past five digits'; end if;
  new.number := k::text;
  return new;
end $$;
create trigger client_assign_number before insert on clients
  for each row execute function client_assign_number();

create function client_number_guard() returns trigger
language plpgsql as $$
begin
  if new.number is distinct from old.number then raise exception 'A client''s number can''t change'; end if;
  return new;
end $$;
create trigger client_number_guard before update on clients
  for each row execute function client_number_guard();
