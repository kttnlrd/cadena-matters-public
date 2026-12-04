-- Core practice-management schema: staff, clients, matters, time, disbursements.
-- Trust accounting is in the next migration.


-- ---------------------------------------------------------------- staff
create type staff_role as enum ('admin', 'fee_earner', 'support', 'accounts');

create table staff (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid unique,                 -- auth.users.id, linked on first sign-in
  email         text not null unique check (email = lower(email)),
  display_name  text not null,
  initials      text not null,
  role          staff_role not null default 'fee_earner',
  default_rate  numeric(10,2) not null default 0 check (default_rate >= 0),
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

-- The signed-in user's staff row. Null when the user is not staff.
create function current_staff_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from staff where user_id = auth.uid() and active
$$;

create function has_role(variadic roles staff_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = auth.uid() and active and role = any(roles))
$$;

-- ---------------------------------------------------------------- clients
create sequence client_no_seq;

create table clients (
  id          uuid primary key default gen_random_uuid(),
  number      text not null unique default 'C' || lpad(nextval('client_no_seq')::text, 5, '0'),
  name        text not null,
  kind        text not null default 'company' check (kind in ('person', 'company', 'trust', 'partnership', 'smsf')),
  abn         text,
  email       text,
  phone       text,
  address     text,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- matters
create sequence matter_no_seq;
create type matter_status as enum ('open', 'on_hold', 'closed');
create type billing_basis as enum ('hourly', 'fixed', 'capped');

create table matters (
  id                 uuid primary key default gen_random_uuid(),
  number             text not null unique default 'M' || lpad(nextval('matter_no_seq')::text, 6, '0'),
  client_id          uuid not null references clients(id),
  title              text not null,
  status             matter_status not null default 'open',
  responsible_id     uuid references staff(id),
  billing_basis      billing_basis not null default 'hourly',
  fee_amount         numeric(12,2) check (fee_amount >= 0),  -- fixed fee or cap
  estimate_amount    numeric(12,2) check (estimate_amount >= 0),
  sharepoint_site_id text,
  sharepoint_drive_id text,
  sharepoint_item_id text,
  sharepoint_url     text,
  opened_on          date not null default current_date,
  closed_on          date,
  created_at         timestamptz not null default now(),
  check (billing_basis = 'hourly' or fee_amount is not null),
  check ((status = 'closed') = (closed_on is not null))
);
create index on matters (client_id);

create table matter_rates (
  matter_id  uuid not null references matters(id) on delete cascade,
  staff_id   uuid not null references staff(id),
  rate       numeric(10,2) not null check (rate >= 0),
  primary key (matter_id, staff_id)
);

-- ---------------------------------------------------------------- time
create type entry_status as enum ('draft', 'posted', 'billed', 'written_off');

create table time_entries (
  id          uuid primary key default gen_random_uuid(),
  matter_id   uuid not null references matters(id),
  staff_id    uuid not null references staff(id),
  work_date   date not null,
  minutes     integer not null check (minutes > 0 and minutes <= 24 * 60),
  narration   text not null default '',
  rate        numeric(10,2) not null check (rate >= 0),
  amount      numeric(12,2) generated always as (round(minutes * rate / 60.0, 2)) stored,
  billable    boolean not null default true,
  status      entry_status not null default 'draft',
  invoice_id  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on time_entries (matter_id, status);
create index on time_entries (staff_id, work_date);

-- Rate defaults to the matter rate for the person, else their default rate.
create function time_entry_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.rate is null then
    select coalesce(
      (select rate from matter_rates where matter_id = new.matter_id and staff_id = new.staff_id),
      (select default_rate from staff where id = new.staff_id))
    into new.rate;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger time_entry_defaults before insert or update on time_entries
  for each row execute function time_entry_defaults();

-- Posted time is WIP: only billing may change it, and only its status/invoice.
create function time_entry_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Only draft time can be deleted'; end if;
    return old;
  end if;
  if old.status <> 'draft' and (
       new.matter_id, new.staff_id, new.work_date, new.minutes, new.narration, new.rate, new.billable
     ) is distinct from (
       old.matter_id, old.staff_id, old.work_date, old.minutes, old.narration, old.rate, old.billable) then
    raise exception 'Posted time cannot be edited; write it down or reverse it instead';
  end if;
  if old.status <> 'draft' and new.status = 'draft' then
    raise exception 'Posted time cannot return to draft';
  end if;
  return new;
end $$;
create trigger time_entry_guard before update or delete on time_entries
  for each row execute function time_entry_guard();

-- One running timer per person.
create table timers (
  staff_id        uuid primary key references staff(id) on delete cascade,
  matter_id       uuid references matters(id),
  narration       text not null default '',
  started_at      timestamptz,             -- null when paused
  elapsed_seconds integer not null default 0 check (elapsed_seconds >= 0),
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------- disbursements
create table disbursements (
  id            uuid primary key default gen_random_uuid(),
  matter_id     uuid not null references matters(id),
  incurred_on   date not null,
  description   text not null,
  amount_ex_gst numeric(12,2) not null check (amount_ex_gst > 0),
  gst           numeric(12,2) not null default 0 check (gst >= 0),
  billable      boolean not null default true,
  status        entry_status not null default 'posted',
  invoice_id    uuid,
  created_by    uuid references staff(id),
  created_at    timestamptz not null default now()
);
create index on disbursements (matter_id, status);

-- ---------------------------------------------------------------- WIP view
create view matter_wip with (security_invoker = true) as
select m.id as matter_id,
       coalesce(sum(t.amount) filter (where t.status = 'posted' and t.billable), 0) as unbilled_time,
       coalesce(sum(t.minutes) filter (where t.status = 'posted' and t.billable), 0) as unbilled_minutes,
       coalesce(sum(t.amount) filter (where t.status = 'draft'), 0) as draft_time,
       coalesce((select sum(d.amount_ex_gst) from disbursements d
                 where d.matter_id = m.id and d.status = 'posted' and d.billable), 0) as unbilled_disbursements
from matters m
left join time_entries t on t.matter_id = m.id
group by m.id;

-- ---------------------------------------------------------------- access
alter table staff          enable row level security;
alter table clients        enable row level security;
alter table matters        enable row level security;
alter table matter_rates   enable row level security;
alter table time_entries   enable row level security;
alter table timers         enable row level security;
alter table disbursements  enable row level security;

-- Small firm: every active staff member sees everything.
create policy staff_read   on staff         for select to authenticated using (current_staff_id() is not null);
create policy clients_read on clients       for select to authenticated using (current_staff_id() is not null);
create policy matters_read on matters       for select to authenticated using (current_staff_id() is not null);
create policy rates_read   on matter_rates  for select to authenticated using (current_staff_id() is not null);
create policy time_read    on time_entries  for select to authenticated using (current_staff_id() is not null);
create policy disb_read    on disbursements for select to authenticated using (current_staff_id() is not null);

create policy clients_write on clients for insert to authenticated with check (current_staff_id() is not null);
create policy clients_edit  on clients for update to authenticated using (current_staff_id() is not null);
create policy matters_write on matters for insert to authenticated with check (current_staff_id() is not null);
create policy matters_edit  on matters for update to authenticated using (current_staff_id() is not null);
create policy rates_write   on matter_rates for all to authenticated
  using (has_role('admin', 'accounts')) with check (has_role('admin', 'accounts'));
create policy staff_admin   on staff for all to authenticated
  using (has_role('admin')) with check (has_role('admin'));

-- Time: your own entries; admin and accounts can act on anyone's.
create policy time_insert on time_entries for insert to authenticated
  with check (staff_id = current_staff_id() or has_role('admin', 'accounts'));
create policy time_update on time_entries for update to authenticated
  using (staff_id = current_staff_id() or has_role('admin', 'accounts'));
create policy time_delete on time_entries for delete to authenticated
  using (staff_id = current_staff_id() or has_role('admin', 'accounts'));

create policy timers_own on timers for all to authenticated
  using (staff_id = current_staff_id()) with check (staff_id = current_staff_id());

create policy disb_insert on disbursements for insert to authenticated with check (current_staff_id() is not null);
create policy disb_update on disbursements for update to authenticated using (has_role('admin', 'accounts'));

-- Link a new sign-in to its staff row by email. Unknown emails get no staff row
-- and so see nothing.
create function link_staff_on_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update staff set user_id = new.id where email = lower(new.email) and user_id is null;
  return new;
end $$;
create trigger link_staff_on_signup after insert on auth.users
  for each row execute function link_staff_on_signup();
