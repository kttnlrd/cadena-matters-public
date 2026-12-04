-- Matter numbers by practice area: C-1000 (Commercial), T-1000 (Tax), A-1000 (Admin).
-- Each area counts separately from 1000, gapless (counter row updated in the opening transaction).
-- The area and number are fixed once the matter is opened.

create table practice_areas (
  code        text primary key check (code ~ '^[A-Z]$'),
  name        text not null,
  last_value  bigint not null default 999,
  active      boolean not null default true
);
insert into practice_areas (code, name) values ('C', 'Commercial'), ('T', 'Tax'), ('A', 'Admin');

alter table matters add column area text references practice_areas(code);
update matters set area = 'T';                     -- existing (test) matters are tax work
alter table matters alter column area set not null;
alter table matters alter column area set default 'T';
alter table matters alter column number drop default;
drop sequence matter_no_seq;

-- Renumber existing matters in the order they were opened.
with n as (select id, area, row_number() over (partition by area order by created_at, id) + 999 as k from matters)
update matters m set number = n.area || '-' || n.k from n where n.id = m.id;
update practice_areas p set last_value = greatest(999, coalesce(
  (select max(substring(number from 3)::bigint) from matters where area = p.code), 999));

create function matter_assign_number() returns trigger
language plpgsql security definer set search_path = public as $$
declare k bigint;
begin
  update practice_areas set last_value = last_value + 1 where code = new.area and active returning last_value into k;
  if k is null then raise exception 'Unknown or inactive practice area %', new.area; end if;
  new.number := new.area || '-' || k;
  return new;
end $$;
create trigger matter_assign_number before insert on matters
  for each row execute function matter_assign_number();

create function matter_number_guard() returns trigger
language plpgsql as $$
begin
  if (new.number, new.area) is distinct from (old.number, old.area) then
    raise exception 'A matter''s area and number can''t change once it is opened';
  end if;
  return new;
end $$;
create trigger matter_number_guard before update on matters
  for each row execute function matter_number_guard();

alter table practice_areas enable row level security;
create policy area_read  on practice_areas for select to authenticated using (current_staff_id() is not null);
create policy area_write on practice_areas for update to authenticated using (can('setup')) with check (can('setup'));
revoke insert, delete on practice_areas from anon, authenticated;
revoke update (last_value) on practice_areas from anon, authenticated;
