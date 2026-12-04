-- Wave 1 core: work types, permissions, team data, WIP adjustments (write down / up),
-- invoices with gapless numbers, office payments, and paying an invoice from trust.
-- Money rules live here, not in the app:
--   * only posted, billable, unbilled WIP can go on a draft; an entry sits on one draft at most;
--   * posted invoices and their lines can't change; a posted invoice can be voided only while unpaid;
--   * invoice numbers are gapless (counter row updated in the posting transaction);
--   * payments can't exceed what is owing; trust payments go through the trust ledger rules.

-- ---------------------------------------------------------------- work types
create table work_types (
  code        text primary key check (code ~ '^[A-Z0-9_-]{1,20}$'),
  name        text not null,
  chargeable  boolean not null default true,
  active      boolean not null default true
);
insert into work_types (code, name, chargeable) values
  ('ADVICE', 'Advice', true),
  ('RESEARCH', 'Research', true),
  ('DRAFTING', 'Drafting', true),
  ('MEETING', 'Meetings and calls', true),
  ('CORRESP', 'Correspondence', true),
  ('ATO', 'ATO dealings', true),
  ('ADMIN', 'Admin (non-chargeable)', false);

alter table matters      add column work_type text references work_types(code);
alter table time_entries add column work_type text references work_types(code);

-- ---------------------------------------------------------------- team data
alter table staff add column target_hours_per_day numeric(4,2) not null default 6 check (target_hours_per_day between 0 and 24);
alter table staff add column billing_target_annual numeric(12,2) check (billing_target_annual >= 0);

create table staff_leave (
  id        uuid primary key default gen_random_uuid(),
  staff_id  uuid not null references staff(id) on delete cascade,
  starts_on date not null,
  ends_on   date not null,
  kind      text not null default 'annual' check (kind in ('annual', 'personal', 'public_holiday', 'other')),
  note      text not null default '',
  check (ends_on >= starts_on)
);

-- ---------------------------------------------------------------- permissions
-- Per person, narrowing or widening the role default. Admin always has everything.
create table staff_permissions (
  staff_id     uuid primary key references staff(id) on delete cascade,
  billing      text check (billing in ('none', 'read', 'prepare', 'post')),
  trust        text check (trust in ('none', 'read', 'post')),
  finance      boolean,   -- firm-wide figures (productivity, debtors, realisation)
  others_time  boolean,   -- enter and edit other people's time
  setup        boolean    -- staff, rates, work types, permissions
);

create function perm(p text) returns text
language plpgsql stable security definer set search_path = public as $$
declare s staff; x staff_permissions;
begin
  select * into s from staff where id = current_staff_id();
  if s.id is null then return 'none'; end if;
  if s.role = 'admin' then
    return case p when 'billing' then 'post' when 'trust' then 'post' else 'true' end;
  end if;
  select * into x from staff_permissions where staff_id = s.id;
  return case p
    when 'billing' then coalesce(x.billing, case s.role when 'accounts' then 'post' when 'fee_earner' then 'prepare' else 'read' end)
    when 'trust' then coalesce(x.trust, case s.role when 'accounts' then 'post' else 'read' end)
    when 'finance' then coalesce(x.finance, s.role = 'accounts')::text
    when 'others_time' then coalesce(x.others_time, s.role = 'accounts')::text
    when 'setup' then coalesce(x.setup, false)::text
    else 'none' end;
end $$;

create function can_bill(level text) returns boolean
language sql stable security definer set search_path = public as $$
  select array_position(array['none', 'read', 'prepare', 'post'], perm('billing'))
      >= array_position(array['none', 'read', 'prepare', 'post'], level)
$$;
create function can(p text) returns boolean
language sql stable security definer set search_path = public as $$ select perm(p) = 'true' $$;

-- Every permission for the signed-in person, for the app to show or hide controls.
create function my_permissions() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('billing', perm('billing'), 'trust', perm('trust'), 'finance', can('finance'),
                            'others_time', can('others_time'), 'setup', can('setup'))
$$;

-- Trust posting now follows the trust permission instead of the role alone.
create or replace function has_role(variadic roles staff_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where id = current_staff_id() and active and role = any(roles))
      or (roles @> array['accounts'::staff_role] and perm('trust') = 'post')
$$;

-- ---------------------------------------------------------------- disbursements
alter table disbursements add column kind text not null default 'hard' check (kind in ('soft', 'hard'));
alter table disbursements add column supplier text not null default '';
alter table disbursements add column supplier_ref text not null default '';

create function disbursement_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'billed' or old.invoice_id is not null then raise exception 'Billed disbursements cannot be deleted'; end if;
    return old;
  end if;
  if old.status = 'billed' and (new.matter_id, new.incurred_on, new.description, new.amount_ex_gst, new.gst, new.billable)
       is distinct from (old.matter_id, old.incurred_on, old.description, old.amount_ex_gst, old.gst, old.billable) then
    raise exception 'Billed disbursements cannot be edited';
  end if;
  return new;
end $$;
create trigger disbursement_guard before update or delete on disbursements
  for each row execute function disbursement_guard();
create policy disb_delete on disbursements for delete to authenticated, anon using (can_bill('prepare'));

-- ---------------------------------------------------------------- WIP adjustments
-- Write down (negative) or up (positive) against one WIP item. A batch is one action, undone together.
create table wip_adjustments (
  id               uuid primary key default gen_random_uuid(),
  batch_id         uuid not null,
  time_entry_id    uuid references time_entries(id),
  disbursement_id  uuid references disbursements(id),
  amount           numeric(12,2) not null check (amount <> 0),
  reason           text not null check (reason <> ''),
  created_by       uuid not null references staff(id),
  created_at       timestamptz not null default now(),
  check ((time_entry_id is null) <> (disbursement_id is null))
);
create index on wip_adjustments (time_entry_id);
create index on wip_adjustments (disbursement_id);

-- Unified WIP: each billable item with its recorded value, adjustments and net.
create view wip_items with (security_invoker = true) as
select 'time'::text as kind, t.id, t.matter_id, t.staff_id, t.work_date as item_date, t.minutes,
       t.narration as description, t.rate, t.amount as recorded,
       coalesce((select sum(a.amount) from wip_adjustments a where a.time_entry_id = t.id), 0) as adjustment,
       t.amount + coalesce((select sum(a.amount) from wip_adjustments a where a.time_entry_id = t.id), 0) as net,
       t.status, t.invoice_id, t.work_type, t.billable
from time_entries t
union all
select 'disbursement', d.id, d.matter_id, d.created_by, d.incurred_on, null, d.description, null, d.amount_ex_gst,
       coalesce((select sum(a.amount) from wip_adjustments a where a.disbursement_id = d.id), 0),
       d.amount_ex_gst + coalesce((select sum(a.amount) from wip_adjustments a where a.disbursement_id = d.id), 0),
       d.status, d.invoice_id, null, d.billable
from disbursements d;

-- Allocate a write down/up across items so their net totals p_target, pro rata to net,
-- rounding remainder on the largest item. p_apply false returns the preview only.
create function adjust_wip(p_kinds text[], p_ids uuid[], p_target numeric, p_reason text, p_apply boolean default false)
returns table (item_kind text, item_id uuid, net_before numeric, net_after numeric)
language plpgsql security definer set search_path = public as $$
declare
  total numeric; cnt int; found_cnt int; diff numeric; batch uuid := gen_random_uuid();
  r record; allocated numeric := 0; i int := 0;
begin
  if not can_bill('prepare') then raise exception 'You do not have permission to adjust WIP'; end if;
  if p_target is null or p_target < 0 then raise exception 'Target cannot be negative'; end if;
  if p_apply and coalesce(p_reason, '') = '' then raise exception 'A reason is required'; end if;
  if cardinality(p_ids) = 0 or cardinality(p_ids) <> cardinality(p_kinds) then raise exception 'Select at least one item'; end if;

  select count(*), sum(w.net),
         count(*) filter (where w.status <> 'posted' or w.invoice_id is not null or not w.billable)
    into found_cnt, total, cnt
  from wip_items w join unnest(p_kinds, p_ids) as s(sk, sid) on s.sk = w.kind and s.sid = w.id;
  if found_cnt <> cardinality(p_ids) then raise exception 'Some selected items were not found'; end if;
  if cnt > 0 then raise exception 'Only posted, billable WIP that is not on an invoice can be adjusted'; end if;
  cnt := found_cnt;
  diff := round(p_target - total, 2);

  for r in select w.kind as k, w.id as wid, w.net as wnet
           from wip_items w join unnest(p_kinds, p_ids) as s(sk, sid) on s.sk = w.kind and s.sid = w.id
           order by w.net, w.id
  loop
    i := i + 1;
    item_kind := r.k; item_id := r.wid; net_before := r.wnet;
    -- pro rata to current value; the last (largest) item takes the rounding remainder
    net_after := case when i = cnt then r.wnet + (diff - allocated)
                      when total = 0 then r.wnet + round(diff / cnt, 2)
                      else r.wnet + round(diff * r.wnet / total, 2) end;
    if net_after < 0 then raise exception 'Write-down would take an item below nil'; end if;
    allocated := allocated + (net_after - r.wnet);
    if p_apply and net_after <> r.wnet then
      insert into wip_adjustments (batch_id, time_entry_id, disbursement_id, amount, reason, created_by)
      values (batch, case when r.k = 'time' then r.wid end, case when r.k = 'disbursement' then r.wid end,
              net_after - r.wnet, p_reason, current_staff_id());
    end if;
    return next;
  end loop;
end $$;

-- Undo the adjustment batch that an item belongs to (latest), if nothing in it is invoiced.
create function undo_adjustment_batch(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_bill('prepare') then raise exception 'You do not have permission to adjust WIP'; end if;
  if exists (select 1 from wip_adjustments a
             left join time_entries t on t.id = a.time_entry_id
             left join disbursements d on d.id = a.disbursement_id
             where a.batch_id = p_batch and coalesce(t.invoice_id, d.invoice_id) is not null) then
    raise exception 'Part of this adjustment is already on an invoice';
  end if;
  delete from wip_adjustments where batch_id = p_batch;
end $$;

-- ---------------------------------------------------------------- invoices
create table firm_counters (kind text primary key, last_value bigint not null default 0);
insert into firm_counters values ('invoice', 0);
alter table firm_counters enable row level security;
revoke all on firm_counters from anon, authenticated;

create table invoices (
  id            uuid primary key default gen_random_uuid(),
  number        text unique,                      -- assigned on posting, gapless
  matter_id     uuid not null references matters(id),
  client_id     uuid not null references clients(id),
  status        text not null default 'draft' check (status in ('draft', 'posted', 'void')),
  invoice_date  date,
  due_date      date,
  period_from   date,
  period_to     date,
  notes         text not null default '',
  fees_ex_gst   numeric(12,2) not null default 0,
  disb_ex_gst   numeric(12,2) not null default 0,
  gst           numeric(12,2) not null default 0,
  total         numeric(12,2) not null default 0,
  void_reason   text,
  xero_id       text,
  created_by    uuid not null references staff(id),
  created_at    timestamptz not null default now(),
  posted_by     uuid references staff(id),
  posted_at     timestamptz,
  check ((status = 'draft') = (number is null)),
  check ((status = 'void') = (void_reason is not null))
);
create index on invoices (matter_id);
alter table time_entries  add constraint time_entries_invoice_fk  foreign key (invoice_id) references invoices(id);
alter table disbursements add constraint disbursements_invoice_fk foreign key (invoice_id) references invoices(id);

create table invoice_lines (
  id               uuid primary key default gen_random_uuid(),
  invoice_id       uuid not null references invoices(id) on delete cascade,
  sort             integer not null default 0,
  kind             text not null check (kind in ('time', 'disbursement', 'fixed_fee', 'comment')),
  time_entry_id    uuid unique references time_entries(id),
  disbursement_id  uuid unique references disbursements(id),
  description      text not null default '',
  minutes          integer,
  amount_ex_gst    numeric(12,2) not null default 0,
  gst_rate         numeric(5,4) not null default 0.10 check (gst_rate in (0, 0.10)),
  gst              numeric(12,2) generated always as (round(amount_ex_gst * gst_rate, 2)) stored,
  check (kind <> 'comment' or amount_ex_gst = 0),
  check ((kind = 'time') = (time_entry_id is not null)),
  check ((kind = 'disbursement') = (disbursement_id is not null))
);
create index on invoice_lines (invoice_id);

-- Draft-only changes; posted and void invoices are frozen (except voiding a posted one).
create function invoice_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Only draft invoices can be deleted'; end if;
    return old;
  end if;
  if old.status = 'void' then raise exception 'Void invoices cannot be changed'; end if;
  if old.status = 'posted' and not (new.status = 'void' and
       (new.number, new.matter_id, new.client_id, new.invoice_date, new.due_date, new.fees_ex_gst,
        new.disb_ex_gst, new.gst, new.total) is not distinct from
       (old.number, old.matter_id, old.client_id, old.invoice_date, old.due_date, old.fees_ex_gst,
        old.disb_ex_gst, old.gst, old.total)) then
    raise exception 'Posted invoices cannot be changed; void it instead';
  end if;
  return new;
end $$;
create trigger invoice_guard before update or delete on invoices
  for each row execute function invoice_guard();

create function invoice_line_guard() returns trigger
language plpgsql as $$
declare st text;
begin
  select status into st from invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if st is distinct from 'draft' and st is not null then
    raise exception 'Lines on a posted or void invoice cannot be changed';
  end if;
  if tg_op = 'DELETE' then
    update time_entries set invoice_id = null where id = old.time_entry_id;
    update disbursements set invoice_id = null where id = old.disbursement_id;
    return old;
  end if;
  if tg_op = 'UPDATE' and (new.kind, new.time_entry_id, new.disbursement_id, new.invoice_id)
       is distinct from (old.kind, old.time_entry_id, old.disbursement_id, old.invoice_id) then
    raise exception 'Only a line''s description, amount, GST rate and order can be edited';
  end if;
  return new;
end $$;
create trigger invoice_line_guard before insert or update or delete on invoice_lines
  for each row execute function invoice_line_guard();

-- Totals always recomputed from lines.
create function invoice_recalc(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update invoices i set
    fees_ex_gst = coalesce((select sum(amount_ex_gst) from invoice_lines where invoice_id = i.id and kind in ('time', 'fixed_fee')), 0),
    disb_ex_gst = coalesce((select sum(amount_ex_gst) from invoice_lines where invoice_id = i.id and kind = 'disbursement'), 0),
    -- GST rounded once on the invoice's taxable total, not line by line
    gst         = round(coalesce((select sum(amount_ex_gst) from invoice_lines where invoice_id = i.id and gst_rate = 0.10), 0) * 0.10, 2),
    total       = coalesce((select sum(amount_ex_gst) from invoice_lines where invoice_id = i.id), 0)
                + round(coalesce((select sum(amount_ex_gst) from invoice_lines where invoice_id = i.id and gst_rate = 0.10), 0) * 0.10, 2)
  where i.id = p_id and i.status = 'draft'
$$;
create function invoice_lines_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform invoice_recalc(coalesce(new.invoice_id, old.invoice_id));
  return null;
end $$;
create trigger invoice_lines_changed after insert or update or delete on invoice_lines
  for each row execute function invoice_lines_changed();

-- Make a draft from a matter's unbilled WIP: by date range, or by the ticked items.
create function create_draft_invoice(
  p_matter_id uuid, p_from date default null, p_to date default null,
  p_time_ids uuid[] default null, p_disb_ids uuid[] default null, p_gst_rate numeric default 0.10
) returns invoices
language plpgsql security definer set search_path = public as $$
declare inv invoices; m matters; picked boolean := p_time_ids is not null or p_disb_ids is not null;
begin
  if not can_bill('prepare') then raise exception 'You do not have permission to prepare invoices'; end if;
  select * into m from matters where id = p_matter_id;
  if m.id is null then raise exception 'No such matter'; end if;
  perform pg_advisory_xact_lock(hashtext('bill:' || p_matter_id::text));

  insert into invoices (matter_id, client_id, period_from, period_to, created_by)
  values (m.id, m.client_id, p_from, p_to, current_staff_id()) returning * into inv;

  insert into invoice_lines (invoice_id, sort, kind, time_entry_id, description, minutes, amount_ex_gst, gst_rate)
  select inv.id, row_number() over (order by w.item_date, w.id), 'time', w.id, w.description, w.minutes, w.net, p_gst_rate
  from wip_items w
  where w.kind = 'time' and w.matter_id = m.id and w.status = 'posted' and w.billable and w.invoice_id is null
    and (case when picked then w.id = any(coalesce(p_time_ids, '{}'))
              else (p_from is null or w.item_date >= p_from) and (p_to is null or w.item_date <= p_to) end);

  insert into invoice_lines (invoice_id, sort, kind, disbursement_id, description, amount_ex_gst, gst_rate)
  select inv.id, 1000 + row_number() over (order by w.item_date, w.id), 'disbursement', w.id, w.description, w.net,
         case when d.gst > 0 then 0.10 else 0 end
  from wip_items w join disbursements d on d.id = w.id
  where w.kind = 'disbursement' and w.matter_id = m.id and w.status = 'posted' and w.billable and w.invoice_id is null
    and (case when picked then w.id = any(coalesce(p_disb_ids, '{}'))
              else (p_from is null or w.item_date >= p_from) and (p_to is null or w.item_date <= p_to) end);

  if m.billing_basis = 'fixed' then
    insert into invoice_lines (invoice_id, sort, kind, description, amount_ex_gst, gst_rate)
    values (inv.id, 0, 'fixed_fee', 'Fixed fee', m.fee_amount, p_gst_rate);
    -- time on a fixed-fee matter is shown at nil
    update invoice_lines set amount_ex_gst = 0 where invoice_id = inv.id and kind = 'time';
  end if;

  if not exists (select 1 from invoice_lines where invoice_id = inv.id) then
    raise exception 'There is no unbilled WIP to put on this invoice';
  end if;

  update time_entries t set invoice_id = inv.id from invoice_lines l
   where l.invoice_id = inv.id and l.time_entry_id = t.id;
  update disbursements d set invoice_id = inv.id from invoice_lines l
   where l.invoice_id = inv.id and l.disbursement_id = d.id;
  select * into inv from invoices where id = inv.id;
  return inv;
end $$;

create function post_invoice(p_id uuid, p_invoice_date date default current_date, p_due_days int default 14)
returns invoices
language plpgsql security definer set search_path = public as $$
declare inv invoices; n bigint;
begin
  if not can_bill('post') then raise exception 'You do not have permission to post invoices'; end if;
  select * into inv from invoices where id = p_id for update;
  if inv.status <> 'draft' then raise exception 'Only a draft can be posted'; end if;
  if not exists (select 1 from invoice_lines where invoice_id = p_id and kind <> 'comment') then
    raise exception 'The invoice has no lines';
  end if;
  perform invoice_recalc(p_id);
  update firm_counters set last_value = last_value + 1 where kind = 'invoice' returning last_value into n;
  update invoices set status = 'posted', number = 'INV-' || lpad(n::text, 5, '0'),
    invoice_date = p_invoice_date, due_date = p_invoice_date + p_due_days,
    posted_by = current_staff_id(), posted_at = now()
  where id = p_id returning * into inv;
  update time_entries t set status = 'billed' from invoice_lines l where l.invoice_id = p_id and l.time_entry_id = t.id;
  update disbursements d set status = 'billed' from invoice_lines l where l.invoice_id = p_id and l.disbursement_id = d.id;
  return inv;
end $$;

create function delete_draft_invoice(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_bill('prepare') then raise exception 'You do not have permission to delete drafts'; end if;
  if (select status from invoices where id = p_id) is distinct from 'draft' then
    raise exception 'Only a draft can be deleted';
  end if;
  delete from invoice_lines where invoice_id = p_id;
  delete from invoices where id = p_id;
end $$;

-- ---------------------------------------------------------------- payments
create table payments (
  id                    uuid primary key default gen_random_uuid(),
  invoice_id            uuid not null references invoices(id),
  paid_on               date not null,
  amount                numeric(12,2) not null check (amount > 0),
  method                text not null check (method in ('eft', 'card', 'bpay', 'cheque', 'trust', 'other')),
  reference             text not null default '',
  trust_transaction_id  uuid unique references trust_transactions(id),
  created_by            uuid not null references staff(id),
  created_at            timestamptz not null default now(),
  check ((method = 'trust') = (trust_transaction_id is not null))
);
create index on payments (invoice_id);
create trigger payments_append_only before update or delete on payments
  for each row execute function trust_append_only();

create view invoice_balances with (security_invoker = true) as
select i.id as invoice_id, i.number, i.matter_id, i.client_id, i.status, i.invoice_date, i.due_date, i.total,
       coalesce((select sum(amount) from payments p where p.invoice_id = i.id), 0) as paid,
       i.total - coalesce((select sum(amount) from payments p where p.invoice_id = i.id), 0) as owing
from invoices i;

create function record_payment(p_invoice_id uuid, p_paid_on date, p_amount numeric, p_method text, p_reference text default '')
returns payments
language plpgsql security definer set search_path = public as $$
declare b invoice_balances; p payments;
begin
  if not can_bill('post') then raise exception 'You do not have permission to record payments'; end if;
  if p_method = 'trust' then raise exception 'Use pay_invoice_from_trust() for trust payments'; end if;
  perform 1 from invoices where id = p_invoice_id for update;
  select * into b from invoice_balances where invoice_id = p_invoice_id;
  if b.status <> 'posted' then raise exception 'Payments can only be recorded against a posted invoice'; end if;
  if p_amount > b.owing then raise exception 'Payment % is more than the % owing', p_amount, b.owing; end if;
  insert into payments (invoice_id, paid_on, amount, method, reference, created_by)
  values (p_invoice_id, p_paid_on, p_amount, p_method, coalesce(p_reference, ''), current_staff_id()) returning * into p;
  return p;
end $$;

-- Transfer from the matter's trust ledger to office in payment of a posted invoice.
create function pay_invoice_from_trust(p_invoice_id uuid, p_account_id uuid, p_paid_on date, p_amount numeric)
returns payments
language plpgsql security definer set search_path = public as $$
declare b invoice_balances; t trust_transactions; p payments; c clients;
begin
  if not can_bill('post') then raise exception 'You do not have permission to record payments'; end if;
  perform 1 from invoices where id = p_invoice_id for update;
  select * into b from invoice_balances where invoice_id = p_invoice_id;
  if b.status <> 'posted' then raise exception 'Only a posted invoice can be paid from trust'; end if;
  if p_amount > b.owing then raise exception 'Payment % is more than the % owing', p_amount, b.owing; end if;
  select * into c from clients where id = b.client_id;
  t := post_trust_transaction(p_account_id, 'transfer_to_office', p_paid_on, 'internal', 'Office account',
         'Payment of invoice ' || b.number || ' (' || c.name || ')',
         jsonb_build_array(jsonb_build_object('matter_id', b.matter_id, 'amount', -p_amount)),
         '', 'Invoice ' || b.number);
  insert into payments (invoice_id, paid_on, amount, method, reference, trust_transaction_id, created_by)
  values (p_invoice_id, p_paid_on, p_amount, 'trust', 'Trust txn ' || t.txn_no, t.id, current_staff_id())
  returning * into p;
  return p;
end $$;

create function void_invoice(p_id uuid, p_reason text) returns invoices
language plpgsql security definer set search_path = public as $$
declare inv invoices;
begin
  if not can_bill('post') then raise exception 'You do not have permission to void invoices'; end if;
  if coalesce(p_reason, '') = '' then raise exception 'A reason is required'; end if;
  select * into inv from invoices where id = p_id for update;
  if inv.status <> 'posted' then raise exception 'Only a posted invoice can be voided'; end if;
  if exists (select 1 from payments where invoice_id = p_id) then
    raise exception 'Invoice % has payments; it cannot be voided', inv.number;
  end if;
  -- WIP returns to unbilled; the invoice and its lines stay as the record
  update time_entries t set status = 'posted', invoice_id = null from invoice_lines l
   where l.invoice_id = p_id and l.time_entry_id = t.id;
  update disbursements d set status = 'posted', invoice_id = null from invoice_lines l
   where l.invoice_id = p_id and l.disbursement_id = d.id;
  update invoices set status = 'void', void_reason = p_reason where id = p_id returning * into inv;
  return inv;
end $$;

-- ---------------------------------------------------------------- access
alter table work_types        enable row level security;
alter table staff_leave       enable row level security;
alter table staff_permissions enable row level security;
alter table wip_adjustments   enable row level security;
alter table invoices          enable row level security;
alter table invoice_lines     enable row level security;
alter table payments          enable row level security;

create policy wt_read    on work_types        for select to authenticated using (current_staff_id() is not null);
create policy wt_write   on work_types        for all    to authenticated using (can('setup')) with check (can('setup'));
create policy leave_read on staff_leave       for select to authenticated using (current_staff_id() is not null);
create policy leave_write on staff_leave      for all    to authenticated
  using (can('setup') or staff_id = current_staff_id()) with check (can('setup') or staff_id = current_staff_id());
create policy perm_read  on staff_permissions for select to authenticated using (can('setup') or staff_id = current_staff_id());
create policy perm_write on staff_permissions for all    to authenticated using (can('setup')) with check (can('setup'));
create policy adj_read   on wip_adjustments   for select to authenticated using (can_bill('read'));
create policy inv_read   on invoices          for select to authenticated using (can_bill('read'));
create policy inv_edit   on invoices          for update to authenticated using (can_bill('prepare'));
create policy line_read  on invoice_lines     for select to authenticated using (can_bill('read'));
create policy line_ins   on invoice_lines     for insert to authenticated with check (can_bill('prepare') and kind in ('comment', 'fixed_fee'));
create policy line_edit  on invoice_lines     for update to authenticated using (can_bill('prepare'));
create policy line_del   on invoice_lines     for delete to authenticated using (can_bill('prepare'));
create policy pay_read   on payments          for select to authenticated using (can_bill('read'));

-- Writes to these go through the functions above only.
revoke insert, update, delete, truncate on wip_adjustments, payments from anon, authenticated;
revoke insert, delete on invoices from anon, authenticated;
-- staff edits (rates, targets) need setup permission, alongside the existing admin policy
create policy staff_setup on staff for update to authenticated using (can('setup')) with check (can('setup'));
create policy rates_setup on matter_rates for all to authenticated using (can('setup')) with check (can('setup'));
