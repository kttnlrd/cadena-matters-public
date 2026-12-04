-- Gapless trust transaction and receipt numbers.
-- Sequences and identity columns never roll back, so a refused posting (for
-- example an overdraw caught at commit) used up a number and left a gap. Numbers
-- now come from a counter row per trust account, updated in the same database
-- transaction as the posting: if the posting fails, the counter update rolls back
-- with it. The counter row lock also serialises numbering within an account.
-- Numbering is per trust account, like a receipt book.

create table trust_counters (
  account_id uuid not null references trust_accounts(id),
  kind       text not null check (kind in ('txn', 'receipt')),
  last_value bigint not null check (last_value >= 0),
  primary key (account_id, kind)
);
alter table trust_counters enable row level security;  -- no policies: definer functions only
revoke all on trust_counters from anon, authenticated;

-- Carry on from the highest numbers already issued.
insert into trust_counters (account_id, kind, last_value)
select account_id, 'txn', max(txn_no) from trust_transactions group by account_id;
insert into trust_counters (account_id, kind, last_value)
select account_id, 'receipt', max(substring(receipt_no from 2)::bigint)
from trust_transactions where receipt_no is not null group by account_id;

create function next_trust_number(p_account_id uuid, p_kind text) returns bigint
language sql volatile security definer set search_path = public as $$
  insert into trust_counters (account_id, kind, last_value) values (p_account_id, p_kind, 1)
  on conflict (account_id, kind) do update set last_value = trust_counters.last_value + 1
  returning last_value
$$;
revoke execute on function next_trust_number from public, anon, authenticated;

alter table trust_transactions alter column txn_no drop identity;
alter table trust_transactions drop constraint trust_transactions_txn_no_key;
alter table trust_transactions add constraint trust_txn_no_per_account unique (account_id, txn_no);
alter table trust_transactions drop constraint trust_transactions_receipt_no_key;
alter table trust_transactions add constraint trust_receipt_no_per_account unique (account_id, receipt_no);

-- Numbers are always assigned here; anything the caller supplies is ignored.
create function trust_assign_numbers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.txn_no := next_trust_number(new.account_id, 'txn');
  new.receipt_no := case when new.kind = 'receipt'
    then 'R' || lpad(next_trust_number(new.account_id, 'receipt')::text, 6, '0') end;
  return new;
end $$;
create trigger trust_assign_numbers before insert on trust_transactions
  for each row execute function trust_assign_numbers();

-- Same signature and behaviour as before, minus the receipt sequence.
create or replace function post_trust_transaction(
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

drop sequence trust_receipt_no_seq;
