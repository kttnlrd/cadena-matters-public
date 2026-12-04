-- Hardening after the wave 1 review. Closes direct-write routes around the billing functions,
-- fixes re-billing after a void, fixed-fee and capped billing, trust-paid invoices being reversed,
-- per-person permissions, and a few report and date issues.
--
-- Pattern: billing status and invoice links on time, disbursements, invoices and invoice lines
-- change only inside the billing functions. Those functions raise a transaction-local flag
-- (cadena.billing) that the row guards check; the API roles also lose UPDATE on those columns.

-- ---------------------------------------------------------------- billing flag
create function billing_flag(p_value text) returns text
language plpgsql volatile as $$
declare prev text := coalesce(current_setting('cadena.billing', true), '');
begin
  perform set_config('cadena.billing', p_value, true);
  return prev;
end $$;
create function billing_on() returns boolean
language sql stable as $$ select coalesce(current_setting('cadena.billing', true), '') = 'on' $$;

-- ---------------------------------------------------------------- column privileges
revoke update on invoices, time_entries, disbursements from anon, authenticated;
grant update (notes, period_from, period_to) on invoices to anon, authenticated;
grant update (matter_id, staff_id, work_date, minutes, narration, rate, billable, work_type, status)
  on time_entries to anon, authenticated;
grant update (matter_id, incurred_on, description, amount_ex_gst, gst, billable, kind, supplier, supplier_ref)
  on disbursements to anon, authenticated;

-- ---------------------------------------------------------------- time and disbursement guards
create or replace function time_entry_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.invoice_id is not null or new.status not in ('draft', 'posted') then
      raise exception 'New time must be draft or posted and not on an invoice';
    end if;
    return new;
  end if;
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
  if (new.status, new.invoice_id) is distinct from (old.status, old.invoice_id) and not billing_on()
     and not (old.status = 'draft' and new.status = 'posted' and new.invoice_id is not distinct from old.invoice_id) then
    raise exception 'Billing status of time can only change through billing';
  end if;
  return new;
end $$;
drop trigger time_entry_guard on time_entries;
create trigger time_entry_guard before insert or update or delete on time_entries
  for each row execute function time_entry_guard();

create or replace function disbursement_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.invoice_id is not null or new.status not in ('draft', 'posted') then
      raise exception 'New disbursements must be draft or posted and not on an invoice';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'billed' or old.invoice_id is not null then raise exception 'Billed disbursements cannot be deleted'; end if;
    return old;
  end if;
  if (old.status = 'billed' or old.invoice_id is not null)
     and (new.matter_id, new.incurred_on, new.description, new.amount_ex_gst, new.gst, new.billable)
       is distinct from (old.matter_id, old.incurred_on, old.description, old.amount_ex_gst, old.gst, old.billable) then
    raise exception 'Billed disbursements cannot be edited';
  end if;
  if (new.status, new.invoice_id) is distinct from (old.status, old.invoice_id) and not billing_on()
     and not (old.status = 'draft' and new.status = 'posted' and new.invoice_id is not distinct from old.invoice_id) then
    raise exception 'Billing status of a disbursement can only change through billing';
  end if;
  return new;
end $$;
drop trigger disbursement_guard on disbursements;
create trigger disbursement_guard before insert or update or delete on disbursements
  for each row execute function disbursement_guard();

-- ---------------------------------------------------------------- invoices
alter table invoices add column voided_at timestamptz;

create or replace function invoice_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' or not billing_on() then raise exception 'Only draft invoices can be deleted, with delete_draft_invoice()'; end if;
    return old;
  end if;
  if old.status = 'void' then raise exception 'Void invoices cannot be changed'; end if;
  if not billing_on() then
    if old.status <> 'draft' then raise exception 'Posted invoices cannot be changed; void it instead'; end if;
    if (new.number, new.matter_id, new.client_id, new.status, new.invoice_date, new.due_date, new.fees_ex_gst,
        new.disb_ex_gst, new.gst, new.total, new.void_reason, new.voided_at, new.posted_by, new.posted_at, new.created_by)
       is distinct from
       (old.number, old.matter_id, old.client_id, old.status, old.invoice_date, old.due_date, old.fees_ex_gst,
        old.disb_ex_gst, old.gst, old.total, old.void_reason, old.voided_at, old.posted_by, old.posted_at, old.created_by) then
      raise exception 'Only a draft''s notes and period can be edited directly';
    end if;
    return new;
  end if;
  if old.status = 'posted' and not (new.status = 'void' and
       (new.number, new.matter_id, new.client_id, new.invoice_date, new.due_date, new.fees_ex_gst,
        new.disb_ex_gst, new.gst, new.total) is not distinct from
       (old.number, old.matter_id, old.client_id, old.invoice_date, old.due_date, old.fees_ex_gst,
        old.disb_ex_gst, old.gst, old.total)) then
    raise exception 'Posted invoices cannot be changed; void it instead';
  end if;
  return new;
end $$;

-- A WIP item may sit on many void invoices but only one live (draft or posted) one.
alter table invoice_lines drop constraint invoice_lines_time_entry_id_key;
alter table invoice_lines drop constraint invoice_lines_disbursement_id_key;
create index on invoice_lines (time_entry_id);
create index on invoice_lines (disbursement_id);
alter table invoice_lines drop constraint invoice_lines_kind_check;
alter table invoice_lines add constraint invoice_lines_kind_check
  check (kind in ('time', 'disbursement', 'fixed_fee', 'cap_adjustment', 'comment'));

create or replace function invoice_line_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text; prev text;
begin
  -- lock the invoice so a line change can't race a posting
  select status into st from invoices where id = coalesce(new.invoice_id, old.invoice_id) for update;
  if st is distinct from 'draft' and st is not null then
    raise exception 'Lines on a posted or void invoice cannot be changed';
  end if;
  if tg_op = 'DELETE' then
    prev := billing_flag('on');
    update time_entries set invoice_id = null where id = old.time_entry_id and invoice_id = old.invoice_id;
    update disbursements set invoice_id = null where id = old.disbursement_id and invoice_id = old.invoice_id;
    perform billing_flag(prev);
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.kind in ('time', 'disbursement', 'cap_adjustment') and not billing_on() then
      raise exception 'Time, disbursement and cap lines are added by create_draft_invoice()';
    end if;
    if exists (select 1 from invoice_lines l join invoices i on i.id = l.invoice_id
               where i.status in ('draft', 'posted')
                 and ((new.time_entry_id is not null and l.time_entry_id = new.time_entry_id)
                   or (new.disbursement_id is not null and l.disbursement_id = new.disbursement_id))) then
      raise exception 'That item is already on a live invoice';
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.kind, new.time_entry_id, new.disbursement_id, new.invoice_id)
       is distinct from (old.kind, old.time_entry_id, old.disbursement_id, old.invoice_id) then
    raise exception 'Only a line''s description, amount, GST rate and order can be edited';
  end if;
  return new;
end $$;

create or replace function invoice_recalc(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare prev text := billing_flag('on'); taxable numeric;
begin
  select coalesce(sum(amount_ex_gst), 0) into taxable from invoice_lines where invoice_id = p_id and gst_rate = 0.10;
  update invoices i set
    fees_ex_gst = coalesce((select sum(amount_ex_gst) from invoice_lines
                            where invoice_id = i.id and kind in ('time', 'fixed_fee', 'cap_adjustment')), 0),
    disb_ex_gst = coalesce((select sum(amount_ex_gst) from invoice_lines where invoice_id = i.id and kind = 'disbursement'), 0),
    -- GST rounded once on the invoice's taxable total, not line by line
    gst   = round(taxable * 0.10, 2),
    total = coalesce((select sum(amount_ex_gst) from invoice_lines where invoice_id = i.id), 0) + round(taxable * 0.10, 2)
  where i.id = p_id and i.status = 'draft';
  perform billing_flag(prev);
end $$;

create or replace function create_draft_invoice(
  p_matter_id uuid, p_from date default null, p_to date default null,
  p_time_ids uuid[] default null, p_disb_ids uuid[] default null, p_gst_rate numeric default 0.10
) returns invoices
language plpgsql security definer set search_path = public as $$
declare
  inv invoices; m matters; picked boolean := p_time_ids is not null or p_disb_ids is not null;
  prev text; billed_fees numeric; this_time numeric; remaining numeric;
begin
  if not can_bill('prepare') then raise exception 'You do not have permission to prepare invoices'; end if;
  select * into m from matters where id = p_matter_id;
  if m.id is null then raise exception 'No such matter'; end if;
  perform pg_advisory_xact_lock(hashtext('bill:' || p_matter_id::text));
  prev := billing_flag('on');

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

  -- fees already billed on this matter's posted invoices
  select coalesce(sum(l.amount_ex_gst), 0) into billed_fees
  from invoice_lines l join invoices i on i.id = l.invoice_id
  where i.matter_id = m.id and i.status = 'posted' and l.kind in ('time', 'fixed_fee', 'cap_adjustment');

  if m.billing_basis = 'fixed' then
    -- time on a fixed-fee matter is shown at nil; bill only the part of the fee not yet billed
    update invoice_lines set amount_ex_gst = 0 where invoice_id = inv.id and kind = 'time';
    remaining := m.fee_amount - billed_fees;
    if remaining > 0 then
      insert into invoice_lines (invoice_id, sort, kind, description, amount_ex_gst, gst_rate)
      values (inv.id, 0, 'fixed_fee',
              case when billed_fees = 0 then 'Fixed fee' else 'Fixed fee (balance)' end, remaining, p_gst_rate);
    end if;
  elsif m.billing_basis = 'capped' then
    select coalesce(sum(amount_ex_gst), 0) into this_time from invoice_lines where invoice_id = inv.id and kind = 'time';
    if billed_fees + this_time > m.fee_amount then
      insert into invoice_lines (invoice_id, sort, kind, description, amount_ex_gst, gst_rate)
      values (inv.id, 999, 'cap_adjustment', 'Adjustment to fee cap of ' || to_char(m.fee_amount, 'FM$999,999,990.00'),
              -least(this_time, billed_fees + this_time - m.fee_amount), p_gst_rate);
    end if;
  end if;

  if not exists (select 1 from invoice_lines where invoice_id = inv.id) then
    raise exception 'There is no unbilled WIP to put on this invoice';
  end if;

  update time_entries t set invoice_id = inv.id from invoice_lines l
   where l.invoice_id = inv.id and l.time_entry_id = t.id;
  update disbursements d set invoice_id = inv.id from invoice_lines l
   where l.invoice_id = inv.id and l.disbursement_id = d.id;
  perform invoice_recalc(inv.id);
  perform billing_flag(prev);
  select * into inv from invoices where id = inv.id;
  return inv;
end $$;

create or replace function post_invoice(p_id uuid, p_invoice_date date default null, p_due_days int default 14)
returns invoices
language plpgsql security definer set search_path = public as $$
declare inv invoices; n bigint; prev text; d date := coalesce(p_invoice_date, (now() at time zone 'Australia/Brisbane')::date);
begin
  if not can_bill('post') then raise exception 'You do not have permission to post invoices'; end if;
  select * into inv from invoices where id = p_id for update;
  if inv.status is distinct from 'draft' then raise exception 'Only a draft can be posted'; end if;
  if not exists (select 1 from invoice_lines where invoice_id = p_id and kind <> 'comment') then
    raise exception 'The invoice has no lines';
  end if;
  prev := billing_flag('on');
  perform invoice_recalc(p_id);
  update firm_counters set last_value = last_value + 1 where kind = 'invoice' returning last_value into n;
  update invoices set status = 'posted', number = 'INV-' || lpad(n::text, 5, '0'),
    invoice_date = d, due_date = d + p_due_days, posted_by = current_staff_id(), posted_at = now()
  where id = p_id returning * into inv;
  update time_entries t set status = 'billed' from invoice_lines l where l.invoice_id = p_id and l.time_entry_id = t.id;
  update disbursements d set status = 'billed' from invoice_lines l where l.invoice_id = p_id and l.disbursement_id = d.id;
  perform billing_flag(prev);
  return inv;
end $$;

create or replace function delete_draft_invoice(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare prev text;
begin
  if not can_bill('prepare') then raise exception 'You do not have permission to delete drafts'; end if;
  perform 1 from invoices where id = p_id for update;
  if (select status from invoices where id = p_id) is distinct from 'draft' then
    raise exception 'Only a draft can be deleted';
  end if;
  prev := billing_flag('on');
  delete from invoice_lines where invoice_id = p_id;
  update time_entries set invoice_id = null where invoice_id = p_id;   -- belt and braces
  update disbursements set invoice_id = null where invoice_id = p_id;
  delete from invoices where id = p_id;
  perform billing_flag(prev);
end $$;

create or replace function void_invoice(p_id uuid, p_reason text) returns invoices
language plpgsql security definer set search_path = public as $$
declare inv invoices; prev text;
begin
  if not can_bill('post') then raise exception 'You do not have permission to void invoices'; end if;
  if coalesce(p_reason, '') = '' then raise exception 'A reason is required'; end if;
  select * into inv from invoices where id = p_id for update;
  if inv.status is distinct from 'posted' then raise exception 'Only a posted invoice can be voided'; end if;
  if exists (select 1 from payments where invoice_id = p_id) then
    raise exception 'Invoice % has payments; it cannot be voided', inv.number;
  end if;
  prev := billing_flag('on');
  -- WIP returns to unbilled; the invoice and its lines stay as the record
  update time_entries t set status = 'posted', invoice_id = null from invoice_lines l
   where l.invoice_id = p_id and l.time_entry_id = t.id;
  update disbursements d set status = 'posted', invoice_id = null from invoice_lines l
   where l.invoice_id = p_id and l.disbursement_id = d.id;
  update invoices set status = 'void', void_reason = p_reason, voided_at = now() where id = p_id returning * into inv;
  perform billing_flag(prev);
  return inv;
end $$;

-- ---------------------------------------------------------------- WIP adjustments
create or replace function adjust_wip(p_kinds text[], p_ids uuid[], p_target numeric, p_reason text, p_apply boolean default false)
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
  if (select count(distinct (k, x)) from unnest(p_kinds, p_ids) as u(k, x)) <> cardinality(p_ids) then
    raise exception 'An item was selected twice';
  end if;
  -- same lock as create_draft_invoice, taken before the checks
  perform pg_advisory_xact_lock(hashtext('bill:' || mid::text))
  from (select distinct w.matter_id as mid from wip_items w
        join unnest(p_kinds, p_ids) as s(sk, sid) on s.sk = w.kind and s.sid = w.id order by 1) q;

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

create or replace function undo_adjustment_batch(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_bill('prepare') then raise exception 'You do not have permission to adjust WIP'; end if;
  perform pg_advisory_xact_lock(hashtext('bill:' || mid::text))
  from (select distinct coalesce(t.matter_id, d.matter_id) as mid from wip_adjustments a
        left join time_entries t on t.id = a.time_entry_id
        left join disbursements d on d.id = a.disbursement_id
        where a.batch_id = p_batch order by 1) q;
  if exists (select 1 from wip_adjustments a
             left join time_entries t on t.id = a.time_entry_id
             left join disbursements d on d.id = a.disbursement_id
             where a.batch_id = p_batch and coalesce(t.invoice_id, d.invoice_id) is not null) then
    raise exception 'Part of this adjustment is already on an invoice';
  end if;
  delete from wip_adjustments where batch_id = p_batch;
end $$;

-- ---------------------------------------------------------------- permissions
-- has_role is the role alone again; per-person grants are checked with perm()/can().
create or replace function has_role(variadic roles staff_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where id = current_staff_id() and active and role = any(roles))
$$;

drop policy time_insert on time_entries;
drop policy time_update on time_entries;
drop policy time_delete on time_entries;
create policy time_insert on time_entries for insert to authenticated
  with check (staff_id = current_staff_id() or can('others_time'));
create policy time_update on time_entries for update to authenticated
  using (staff_id = current_staff_id() or can('others_time'));
create policy time_delete on time_entries for delete to authenticated
  using (staff_id = current_staff_id() or can('others_time'));
drop policy rates_write on matter_rates;   -- rates_setup (can('setup')) remains

-- ---------------------------------------------------------------- trust
create or replace function post_trust_transaction(
  p_account_id uuid, p_kind trust_kind, p_txn_date date, p_method trust_method, p_counterparty text,
  p_description text, p_lines jsonb, p_reference text default '', p_authority_ref text default null
) returns trust_transactions
language plpgsql security definer set search_path = public as $$
declare t trust_transactions; l jsonb;
begin
  if perm('trust') <> 'post' then
    raise exception 'You do not have permission to post trust transactions';
  end if;
  if p_kind = 'reversal' then raise exception 'Use reverse_trust_transaction() for reversals'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'A trust transaction needs at least one line';
  end if;
  if not coalesce((select active from trust_accounts where id = p_account_id), false) then
    raise exception 'That trust account is not active';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x join matters m on m.id = (x->>'matter_id')::uuid
             where m.status = 'closed') then
    raise exception 'Trust can''t be posted to a closed matter';
  end if;
  perform pg_advisory_xact_lock(hashtext('trust:' || (x->>'matter_id')))
    from jsonb_array_elements(p_lines) x order by x->>'matter_id';

  insert into trust_transactions (account_id, kind, txn_date, method, counterparty, reference,
                                  description, authority_ref, created_by)
  values (p_account_id, p_kind, p_txn_date, p_method, p_counterparty, coalesce(p_reference, ''),
          p_description, p_authority_ref, current_staff_id())
  returning * into t;
  for l in select * from jsonb_array_elements(p_lines) loop
    insert into trust_entries (transaction_id, matter_id, amount)
    values (t.id, (l->>'matter_id')::uuid, (l->>'amount')::numeric);
  end loop;
  return t;
end $$;

create or replace function reverse_trust_transaction(p_id uuid, p_txn_date date, p_reason text)
returns trust_transactions
language plpgsql security definer set search_path = public as $$
declare o trust_transactions; t trust_transactions; inv text;
begin
  if perm('trust') <> 'post' then
    raise exception 'You do not have permission to reverse trust transactions';
  end if;
  select * into o from trust_transactions where id = p_id;
  if o.id is null then raise exception 'No such trust transaction'; end if;
  if o.kind = 'reversal' then raise exception 'A reversal cannot itself be reversed'; end if;
  if exists (select 1 from trust_transactions where reverses_id = o.id) then
    raise exception 'Trust transaction % has already been reversed', o.txn_no;
  end if;
  select i.number into inv from payments p join invoices i on i.id = p.invoice_id where p.trust_transaction_id = o.id;
  if inv is not null then
    raise exception 'Trust transaction % paid invoice %; it can''t be reversed while that payment stands', o.txn_no, inv;
  end if;
  perform pg_advisory_xact_lock(hashtext('trust:' || matter_id::text))
    from trust_entries where transaction_id = o.id order by matter_id;

  insert into trust_transactions (account_id, kind, txn_date, method, counterparty, reference,
                                  description, reverses_id, created_by)
  values (o.account_id, 'reversal', p_txn_date, 'internal', o.counterparty, o.reference,
          'Reversal of ' || o.txn_no || ': ' || p_reason, o.id, current_staff_id())
  returning * into t;
  insert into trust_entries (transaction_id, matter_id, amount)
    select t.id, matter_id, -amount from trust_entries where transaction_id = o.id;
  return t;
end $$;

-- Reconciliation: same body, permission now per person.
create or replace function record_trust_reconciliation(
  p_account_id uuid, p_as_at date, p_bank_balance numeric,
  p_unpresented numeric default 0, p_uncleared numeric default 0, p_notes text default ''
) returns trust_reconciliations
language plpgsql security definer set search_path = public as $$
declare r trust_reconciliations;
begin
  if perm('trust') <> 'post' then
    raise exception 'You do not have permission to record reconciliations';
  end if;
  insert into trust_reconciliations (account_id, as_at, bank_statement_balance, unpresented_total,
    uncleared_total, cashbook_balance, ledger_total, negative_ledgers, notes, prepared_by)
  select p_account_id, p_as_at, p_bank_balance, p_unpresented, p_uncleared,
         coalesce((select sum(e.amount) from trust_entries e join trust_transactions x on x.id = e.transaction_id
                   where x.account_id = p_account_id and x.txn_date <= p_as_at), 0),
         coalesce((select sum(b) from (
                     select sum(e.amount) b from trust_entries e join trust_transactions x on x.id = e.transaction_id
                     where x.account_id = p_account_id and x.txn_date <= p_as_at group by e.matter_id) s), 0),
         (select count(*) from (
            select 1 from trust_entries e join trust_transactions x on x.id = e.transaction_id
            where x.account_id = p_account_id and x.txn_date <= p_as_at
            group by e.matter_id having sum(e.amount) < 0) n),
         coalesce(p_notes, ''), current_staff_id()
  returning * into r;
  return r;
end $$;

-- ---------------------------------------------------------------- matter closing
create or replace function matter_close_blockers(p_matter_id uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select array_remove(array[
    (select 'trust balance of ' || sum(balance)::text from trust_matter_balances
      where matter_id = p_matter_id having sum(balance) <> 0),
    case when exists (select 1 from wip_items w left join invoices i on i.id = w.invoice_id
                      where w.matter_id = p_matter_id and w.status = 'posted' and w.billable and w.net <> 0
                        and (w.invoice_id is null or i.status <> 'posted'))
         then 'unbilled WIP' end,
    case when exists (select 1 from time_entries where matter_id = p_matter_id and status = 'draft')
         then 'draft time entries' end,
    case when exists (select 1 from invoices where matter_id = p_matter_id and status = 'draft')
         then 'a draft invoice' end
  ], null)
$$;
revoke execute on function matter_close_blockers(uuid) from public, anon;
grant execute on function matter_close_blockers(uuid) to authenticated;

-- ---------------------------------------------------------------- reports
-- Debtors as at a past date include invoices voided after that date.
create or replace function fin_debtors(p_as_at date default current_date)
returns table (invoice_id uuid, number text, client_id uuid, client_name text, matter_id uuid, matter_number text,
               invoice_date date, due_date date, total numeric, paid numeric, owing numeric, days_past_due integer,
               current_amt numeric, d1_30 numeric, d31_60 numeric, d61_90 numeric, d90_plus numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  with x as (
    select i.id as iid, i.number as inum, i.client_id as cid, c.name as cname, i.matter_id as mid, m.number as mno,
           i.invoice_date as idate, i.due_date as ddate, i.total as itotal,
           coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.paid_on <= p_as_at), 0) as ipaid
    from invoices i join clients c on c.id = i.client_id join matters m on m.id = i.matter_id
    where (i.status = 'posted' or (i.status = 'void' and (i.voided_at at time zone 'Australia/Brisbane')::date > p_as_at))
      and i.invoice_date <= p_as_at
  ), y as (select x.*, x.itotal - x.ipaid as iowing, (p_as_at - x.ddate) as dpd from x)
  select y.iid, y.inum, y.cid, y.cname, y.mid, y.mno, y.idate, y.ddate, y.itotal, y.ipaid, y.iowing, y.dpd,
         case when y.dpd <= 0 then y.iowing else 0 end,
         case when y.dpd between 1 and 30 then y.iowing else 0 end,
         case when y.dpd between 31 and 60 then y.iowing else 0 end,
         case when y.dpd between 61 and 90 then y.iowing else 0 end,
         case when y.dpd > 90 then y.iowing else 0 end
  from y where y.iowing > 0 order by y.cname, y.idate, y.inum;
end $$;

-- Dates (current_date, timestamp::date) follow Brisbane time, not the server's UTC.
do $$ begin
  execute format('alter database %I set timezone to %L', current_database(), 'Australia/Brisbane');
end $$;

revoke execute on function billing_flag(text) from public, anon, authenticated;
