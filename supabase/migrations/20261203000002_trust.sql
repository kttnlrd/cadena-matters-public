-- Trust accounting. Rules are enforced by the database, not the app:
--   * the ledger is append-only: no UPDATE, DELETE or TRUNCATE, ever; errors are
--     corrected by a reversal transaction;
--   * no matter's trust balance may go below zero at any point in date order;
--   * receipts only credit, withdrawals only debit, inter-matter transfers net to nil;
--   * a transaction can be reversed once, by an exact negation;
--   * postings only go through post_trust_transaction(), by admin or accounts staff.
-- The mapping of these records to the Legal Profession Regulation 2017 (Qld)
-- is still to be checked line by line; see docs/trust-rules.md.

create table trust_accounts (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  bank           text not null,
  bsb            text not null,
  account_number text not null,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (bsb, account_number)
);

create type trust_kind as enum ('receipt', 'withdrawal', 'transfer_to_office', 'inter_matter_transfer', 'reversal');
create type trust_method as enum ('eft', 'bpay', 'cheque', 'cash', 'internal');

create sequence trust_receipt_no_seq;

create table trust_transactions (
  id            uuid primary key default gen_random_uuid(),
  txn_no        bigint generated always as identity unique,
  account_id    uuid not null references trust_accounts(id),
  kind          trust_kind not null,
  txn_date      date not null,
  method        trust_method not null,
  counterparty  text not null,          -- payer for receipts, payee for withdrawals
  reference     text not null default '',  -- bank or cheque reference
  description   text not null,
  authority_ref text,                   -- written authority / bill number for withdrawals
  receipt_no    text unique,            -- issued for receipts
  reverses_id   uuid unique references trust_transactions(id),
  created_by    uuid not null references staff(id),
  created_at    timestamptz not null default now(),
  check ((kind = 'reversal') = (reverses_id is not null)),
  check ((kind = 'receipt') = (receipt_no is not null)),
  constraint withdrawal_needs_authority
    check (kind not in ('withdrawal', 'transfer_to_office') or coalesce(authority_ref, '') <> '')
);
create index on trust_transactions (account_id, txn_date, txn_no);

create table trust_entries (
  id              uuid primary key default gen_random_uuid(),
  transaction_id  uuid not null references trust_transactions(id),
  matter_id       uuid not null references matters(id),
  amount          numeric(14,2) not null check (amount <> 0),  -- + into trust, - out of trust
  unique (transaction_id, matter_id)
);
create index on trust_entries (matter_id);

-- ---------------------------------------------------------------- append-only
create function trust_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'Trust records are append-only; post a reversal instead';
end $$;
create trigger trust_txn_no_update before update or delete on trust_transactions
  for each row execute function trust_append_only();
create trigger trust_txn_no_truncate before truncate on trust_transactions
  for each statement execute function trust_append_only();
create trigger trust_entry_no_update before update or delete on trust_entries
  for each row execute function trust_append_only();
create trigger trust_entry_no_truncate before truncate on trust_entries
  for each statement execute function trust_append_only();

-- ---------------------------------------------------------------- integrity at commit
-- Checked when the transaction commits, so a multi-line posting is judged whole.
create function trust_txn_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t       trust_transactions;
  n       int;
  pos     int;
  neg     int;
  total   numeric;
  bad     record;
begin
  select * into t from trust_transactions where id = new.transaction_id;
  select count(*), count(*) filter (where amount > 0), count(*) filter (where amount < 0), coalesce(sum(amount), 0)
    into n, pos, neg, total
    from trust_entries where transaction_id = t.id;

  if t.kind = 'receipt' and neg > 0 then
    raise exception 'Trust receipt % has a debit line', t.txn_no;
  elsif t.kind in ('withdrawal', 'transfer_to_office') and pos > 0 then
    raise exception 'Trust withdrawal % has a credit line', t.txn_no;
  elsif t.kind = 'inter_matter_transfer' and (n < 2 or total <> 0) then
    raise exception 'Inter-matter transfer % must have two or more lines netting to nil', t.txn_no;
  elsif t.kind = 'reversal' then
    -- exact negation of the original, line for line
    if exists (
      select 1 from (
        select matter_id, amount from trust_entries where transaction_id = t.reverses_id
      ) o full join (
        select matter_id, -amount as amount from trust_entries where transaction_id = t.id
      ) r using (matter_id)
      where o.amount is distinct from r.amount
    ) then
      raise exception 'Reversal % does not exactly negate the original transaction', t.txn_no;
    end if;
    if (select account_id from trust_transactions where id = t.reverses_id) <> t.account_id then
      raise exception 'Reversal % is on a different trust account from the original', t.txn_no;
    end if;
  end if;

  -- No matter may be overdrawn at any point in date order.
  for bad in
    select matter_id, min(running) as low from (
      select e.matter_id,
             sum(e.amount) over (partition by e.matter_id
                                 order by x.txn_date, x.txn_no
                                 rows between unbounded preceding and current row) as running
      from trust_entries e
      join trust_transactions x on x.id = e.transaction_id
      where x.account_id = t.account_id
        and e.matter_id in (select matter_id from trust_entries where transaction_id = t.id)
    ) s group by matter_id having min(running) < 0
  loop
    raise exception 'Trust ledger for matter % would be overdrawn (low point %)',
      (select number from matters where id = bad.matter_id), bad.low;
  end loop;
  return null;
end $$;

create constraint trigger trust_entry_check
  after insert on trust_entries deferrable initially deferred
  for each row execute function trust_txn_check();

-- A header with no lines is caught here.
create function trust_txn_has_lines() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from trust_entries where transaction_id = new.id) then
    raise exception 'Trust transaction % has no lines', new.txn_no;
  end if;
  return null;
end $$;
create constraint trigger trust_txn_has_lines
  after insert on trust_transactions deferrable initially deferred
  for each row execute function trust_txn_has_lines();

-- ---------------------------------------------------------------- posting
-- lines: [{"matter_id": "...", "amount": 123.45}, ...] with signs as stored.
create function post_trust_transaction(
  p_account_id    uuid,
  p_kind          trust_kind,
  p_txn_date      date,
  p_method        trust_method,
  p_counterparty  text,
  p_description   text,
  p_lines         jsonb,
  p_reference     text default '',
  p_authority_ref text default null
) returns trust_transactions
language plpgsql security definer set search_path = public as $$
declare
  me  uuid := current_staff_id();
  t   trust_transactions;
  l   jsonb;
begin
  if not has_role('admin', 'accounts') then
    raise exception 'Only admin or accounts staff can post trust transactions';
  end if;
  if p_kind = 'reversal' then
    raise exception 'Use reverse_trust_transaction() for reversals';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'A trust transaction needs at least one line';
  end if;
  -- Serialise postings per matter so two concurrent withdrawals cannot both pass.
  perform pg_advisory_xact_lock(hashtext('trust:' || (x->>'matter_id')))
    from jsonb_array_elements(p_lines) x order by x->>'matter_id';

  insert into trust_transactions (account_id, kind, txn_date, method, counterparty, reference,
                                  description, authority_ref, receipt_no, created_by)
  values (p_account_id, p_kind, p_txn_date, p_method, p_counterparty, coalesce(p_reference, ''),
          p_description, p_authority_ref,
          case when p_kind = 'receipt' then 'R' || lpad(nextval('trust_receipt_no_seq')::text, 6, '0') end,
          me)
  returning * into t;

  for l in select * from jsonb_array_elements(p_lines) loop
    insert into trust_entries (transaction_id, matter_id, amount)
    values (t.id, (l->>'matter_id')::uuid, (l->>'amount')::numeric);
  end loop;
  return t;
end $$;

create function reverse_trust_transaction(p_id uuid, p_txn_date date, p_reason text)
returns trust_transactions
language plpgsql security definer set search_path = public as $$
declare
  o trust_transactions;
  t trust_transactions;
begin
  if not has_role('admin', 'accounts') then
    raise exception 'Only admin or accounts staff can reverse trust transactions';
  end if;
  select * into o from trust_transactions where id = p_id;
  if o.id is null then raise exception 'No such trust transaction'; end if;
  if o.kind = 'reversal' then raise exception 'A reversal cannot itself be reversed'; end if;
  if exists (select 1 from trust_transactions where reverses_id = o.id) then
    raise exception 'Trust transaction % has already been reversed', o.txn_no;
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

-- ---------------------------------------------------------------- views
create view trust_matter_ledger with (security_invoker = true) as
select e.matter_id, x.account_id, x.txn_no, x.txn_date, x.kind, x.receipt_no, x.counterparty,
       x.reference, x.description, x.authority_ref, e.amount,
       sum(e.amount) over (partition by x.account_id, e.matter_id
                           order by x.txn_date, x.txn_no) as balance
from trust_entries e join trust_transactions x on x.id = e.transaction_id;

create view trust_matter_balances with (security_invoker = true) as
select x.account_id, e.matter_id, sum(e.amount) as balance
from trust_entries e join trust_transactions x on x.id = e.transaction_id
group by x.account_id, e.matter_id;

-- Three-way reconciliation snapshot as at a date. The bank statement balance and
-- unpresented / uncleared items come from the statement; cashbook and ledger totals
-- are computed here and stored so the record cannot drift.
create table trust_reconciliations (
  id                    uuid primary key default gen_random_uuid(),
  account_id            uuid not null references trust_accounts(id),
  as_at                 date not null,
  bank_statement_balance numeric(14,2) not null,
  unpresented_total     numeric(14,2) not null default 0,  -- withdrawals not yet through the bank
  uncleared_total       numeric(14,2) not null default 0,  -- deposits not yet through the bank
  cashbook_balance      numeric(14,2) not null,
  ledger_total          numeric(14,2) not null,
  negative_ledgers      integer not null,
  reconciled            boolean generated always as (
                          bank_statement_balance - unpresented_total + uncleared_total = cashbook_balance
                          and cashbook_balance = ledger_total
                          and negative_ledgers = 0) stored,
  notes                 text not null default '',
  prepared_by           uuid not null references staff(id),
  prepared_at           timestamptz not null default now(),
  unique (account_id, as_at)
);
create trigger trust_rec_no_update before update or delete on trust_reconciliations
  for each row execute function trust_append_only();

create function record_trust_reconciliation(
  p_account_id uuid, p_as_at date, p_bank_balance numeric,
  p_unpresented numeric default 0, p_uncleared numeric default 0, p_notes text default ''
) returns trust_reconciliations
language plpgsql security definer set search_path = public as $$
declare r trust_reconciliations;
begin
  if not has_role('admin', 'accounts') then
    raise exception 'Only admin or accounts staff can record reconciliations';
  end if;
  insert into trust_reconciliations (account_id, as_at, bank_statement_balance, unpresented_total,
    uncleared_total, cashbook_balance, ledger_total, negative_ledgers, notes, prepared_by)
  select p_account_id, p_as_at, p_bank_balance, p_unpresented, p_uncleared,
         -- cashbook: every transaction's net movement
         coalesce((select sum(e.amount) from trust_entries e join trust_transactions x on x.id = e.transaction_id
                   where x.account_id = p_account_id and x.txn_date <= p_as_at), 0),
         -- ledger total: sum of each matter's balance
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

-- ---------------------------------------------------------------- access
alter table trust_accounts        enable row level security;
alter table trust_transactions    enable row level security;
alter table trust_entries         enable row level security;
alter table trust_reconciliations enable row level security;

create policy trust_acct_read on trust_accounts        for select to authenticated using (current_staff_id() is not null);
create policy trust_txn_read  on trust_transactions    for select to authenticated using (current_staff_id() is not null);
create policy trust_ent_read  on trust_entries         for select to authenticated using (current_staff_id() is not null);
create policy trust_rec_read  on trust_reconciliations for select to authenticated using (current_staff_id() is not null);
create policy trust_acct_admin on trust_accounts for all to authenticated
  using (has_role('admin')) with check (has_role('admin'));

-- No direct writes to the ledger from the API: posting functions only.
revoke insert, update, delete, truncate on trust_transactions, trust_entries, trust_reconciliations
  from anon, authenticated;
revoke execute on function post_trust_transaction, reverse_trust_transaction, record_trust_reconciliation
  from public, anon;
grant execute on function post_trust_transaction, reverse_trust_transaction, record_trust_reconciliation
  to authenticated;
