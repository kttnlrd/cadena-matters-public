-- A reconciliation that didn't agree has to be redone for the same date. Records stay
-- append-only, so a redo is a new record beside the first; prepared_at orders them.
alter table trust_reconciliations drop constraint trust_reconciliations_account_id_as_at_key;
create index trust_reconciliations_account_as_at on trust_reconciliations (account_id, as_at desc, prepared_at desc);
