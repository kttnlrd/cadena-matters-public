-- CadenaX billing parity: billing notes (matter tasks), the billing worklist with CadenaX's columns,
-- "Why didn't this bill?", and the firm's details for the tax invoice.

-- ---------------------------------------------------------------- matter tasks (billing notes, to-dos)
-- CadenaX kept billing notes as MatterX matter tasks; here they are their own table.
-- Everyone on staff reads them; the author, or anyone who can prepare bills, changes them.
create table matter_tasks (
  id           uuid primary key default gen_random_uuid(),
  matter_id    uuid not null references matters(id) on delete cascade,
  kind         text not null default 'billing_note' check (kind in ('billing_note', 'todo')),
  description  text not null check (btrim(description) <> '' and length(description) <= 500),
  status       text not null default 'open' check (status in ('open', 'done')),
  created_by   uuid not null default current_staff_id() references staff(id),
  created_at   timestamptz not null default now(),
  done_at      timestamptz,
  check ((status = 'done') = (done_at is not null))
);
create index on matter_tasks (matter_id, status);

-- done_at follows status; author, matter, kind and created_at never change.
create function matter_task_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.done_at := case when new.status = 'done' then now() end;
    return new;
  end if;
  if (new.matter_id, new.kind, new.created_by, new.created_at) is distinct from
     (old.matter_id, old.kind, old.created_by, old.created_at) then
    raise exception 'Only a task''s description and status can change';
  end if;
  new.done_at := case when new.status = 'done' then coalesce(old.done_at, now()) end;
  return new;
end $$;
create trigger matter_task_guard before insert or update on matter_tasks
  for each row execute function matter_task_guard();

alter table matter_tasks enable row level security;
create policy task_read on matter_tasks for select to authenticated using (current_staff_id() is not null);
create policy task_insert on matter_tasks for insert to authenticated
  with check (current_staff_id() is not null and created_by = current_staff_id());
create policy task_update on matter_tasks for update to authenticated
  using (created_by = current_staff_id() or can_bill('prepare'))
  with check (created_by = current_staff_id() or can_bill('prepare'));
create policy task_delete on matter_tasks for delete to authenticated
  using (created_by = current_staff_id() or can_bill('prepare'));
revoke all on matter_tasks from anon;
revoke update on matter_tasks from authenticated;
grant update (description, status) on matter_tasks to authenticated;

-- ---------------------------------------------------------------- billing worklist
-- One row per matter with draft time, unbilled WIP or a draft invoice (CadenaX's columns).
-- Estimate used is as CadenaX: unbilled WIP + draft invoices + posted invoices, all ex GST.
-- Invoice figures follow the reader's billing permission (security invoker).
create view billing_worklist with (security_invoker = true) as
with t as (
  select matter_id, sum(minutes) as draft_minutes, sum(amount) filter (where billable) as draft_value
  from time_entries where status = 'draft' group by matter_id
), w as (
  select matter_id,
         sum(minutes) filter (where kind = 'time')       as posted_minutes,
         sum(net) filter (where kind = 'time')           as posted_time,
         sum(net) filter (where kind = 'disbursement')   as posted_disb,
         min(item_date)                                  as oldest_wip
  from wip_items where status = 'posted' and billable and invoice_id is null group by matter_id
), i as (
  select matter_id,
         count(*) filter (where status = 'draft')                        as draft_invoices,
         sum(fees_ex_gst + disb_ex_gst) filter (where status = 'draft')  as draft_invoice_ex_gst,
         sum(fees_ex_gst + disb_ex_gst) filter (where status = 'posted') as invoiced_ex_gst
  from invoices where status in ('draft', 'posted') group by matter_id
), tr as (
  select matter_id, sum(balance) as trust_held from trust_matter_balances group by matter_id
), n as (
  select matter_id, count(*) as open_notes, string_agg(description, E'\n' order by created_at) as notes
  from matter_tasks where kind = 'billing_note' and status = 'open' group by matter_id
)
select m.id as matter_id, m.number, m.title, m.status, m.client_id, m.responsible_id, m.billing_basis,
       m.estimate_amount,
       coalesce(t.draft_minutes, 0)        as draft_minutes,
       coalesce(t.draft_value, 0)          as draft_value,
       coalesce(w.posted_minutes, 0)       as posted_minutes,
       coalesce(w.posted_time, 0)          as posted_time,
       coalesce(w.posted_disb, 0)          as posted_disb,
       w.oldest_wip,
       coalesce(i.draft_invoices, 0)       as draft_invoices,
       coalesce(i.draft_invoice_ex_gst, 0) as draft_invoice_ex_gst,
       coalesce(i.invoiced_ex_gst, 0)      as invoiced_ex_gst,
       coalesce(tr.trust_held, 0)          as trust_held,
       coalesce(n.open_notes, 0)           as open_notes,
       n.notes,
       case when m.estimate_amount > 0 then
         round((coalesce(w.posted_time, 0) + coalesce(w.posted_disb, 0) + coalesce(i.draft_invoice_ex_gst, 0)
                + coalesce(i.invoiced_ex_gst, 0)) / m.estimate_amount * 100, 1)
       end as estimate_used_pct
from matters m
left join t  on t.matter_id = m.id
left join w  on w.matter_id = m.id
left join i  on i.matter_id = m.id
left join tr on tr.matter_id = m.id
left join n  on n.matter_id = m.id
where t.matter_id is not null or w.matter_id is not null or coalesce(i.draft_invoices, 0) > 0;

-- ---------------------------------------------------------------- why didn't this bill?
-- The matter's time and disbursements that are not in unbilled WIP (or, with a date range, that a
-- draft for that range would leave out), each with the reason. Runs as the caller, so RLS applies:
-- without billing read the invoice number and status come back empty.
create function why_not_billed(p_matter_id uuid, p_from date default null, p_to date default null)
returns table (kind text, id uuid, item_date date, staff_id uuid, description text, minutes integer,
               amount numeric, reason text, invoice_id uuid, invoice_number text, invoice_status text)
language sql stable security invoker set search_path = public as $$
  select w.kind, w.id, w.item_date, w.staff_id, w.description, w.minutes, w.net,
         case
           when w.status = 'draft'       then 'draft'
           when w.status = 'written_off' then 'written_off'
           when w.invoice_id is not null or w.status = 'billed' then 'on_invoice'
           when not w.billable           then 'non_billable'
           else 'outside_range'
         end,
         w.invoice_id, i.number, i.status
  from wip_items w
  left join invoices i on i.id = w.invoice_id
  where w.matter_id = p_matter_id
    and not (w.status = 'posted' and w.billable and w.invoice_id is null
             and (p_from is null or w.item_date >= p_from) and (p_to is null or w.item_date <= p_to))
  order by w.item_date, w.kind, w.id
$$;
revoke execute on function why_not_billed(uuid, date, date) from public, anon;
grant execute on function why_not_billed(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------- firm details for the invoice
-- One row. Blank until filled in under Setup > Firm.
create table firm_settings (
  id                   boolean primary key default true check (id),
  legal_name           text not null default '',
  trading_name         text not null default '',
  abn                  text not null default '',
  address              text not null default '',
  phone                text not null default '',
  email                text not null default '',
  website              text not null default '',
  bank_account_name    text not null default '',
  bank_bsb             text not null default '',
  bank_account_number  text not null default '',
  payment_terms        text not null default '',
  invoice_footer       text not null default '',
  default_due_days     integer not null default 14 check (default_due_days between 0 and 365),
  updated_by           uuid references staff(id),
  updated_at           timestamptz not null default now()
);
insert into firm_settings (id) values (true);

create function firm_settings_stamp() returns trigger
language plpgsql as $$
begin
  new.id := true;
  new.updated_by := current_staff_id();
  new.updated_at := now();
  return new;
end $$;
create trigger firm_settings_stamp before update on firm_settings
  for each row execute function firm_settings_stamp();

alter table firm_settings enable row level security;
create policy firm_read  on firm_settings for select to authenticated using (true);
create policy firm_write on firm_settings for update to authenticated using (can('setup')) with check (can('setup'));
revoke all on firm_settings from anon;
revoke insert, delete, truncate on firm_settings from authenticated;
