-- Matter view (CadenaX parity): move time to another matter, and return posted time to draft.
--
-- Rules for both functions:
--   * only time that is draft or posted and not on a live invoice (invoice_id is null);
--     billed and written-off time is refused
--   * drafts: the owner, or someone with others_time
--   * posted time: billing prepare (the same people who can write WIP down or draft a bill)
--   * all or nothing: one refused entry refuses the lot
--   * the billing lock on each matter involved is taken first, as create_draft_invoice does,
--     so a move can't race a draft invoice being built
-- Moving re-resolves the rate only when the target matter has a matter rate for the person;
-- otherwise the entry keeps its rate (the person's default rate isn't re-applied).

-- The guard lets billing functions (billing_flag('on')) move posted time between matters,
-- re-rate it, and return unbilled posted time to draft. Everything else is unchanged.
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
       new.staff_id, new.work_date, new.minutes, new.narration, new.billable
     ) is distinct from (
       old.staff_id, old.work_date, old.minutes, old.narration, old.billable) then
    raise exception 'Posted time cannot be edited; write it down or reverse it instead';
  end if;
  if old.status <> 'draft' and (new.matter_id, new.rate) is distinct from (old.matter_id, old.rate)
     and not (billing_on() and old.status = 'posted' and old.invoice_id is null) then
    raise exception 'Posted time cannot be edited; write it down or reverse it instead';
  end if;
  if old.status <> 'draft' and new.status = 'draft'
     and not (billing_on() and old.status = 'posted' and old.invoice_id is null and new.invoice_id is null) then
    raise exception 'Posted time cannot return to draft';
  end if;
  if (new.status, new.invoice_id) is distinct from (old.status, old.invoice_id) and not billing_on()
     and not (old.status = 'draft' and new.status = 'posted' and new.invoice_id is not distinct from old.invoice_id) then
    raise exception 'Billing status of time can only change through billing';
  end if;
  return new;
end $$;

-- Checks shared by both functions; locks the rows and returns them.
create function matter_view_lock_time(p_ids uuid[], p_extra_matter uuid default null)
returns setof time_entries
language plpgsql security definer set search_path = public as $$
declare me uuid := current_staff_id(); r time_entries; n int;
begin
  if me is null then raise exception 'Not signed in as staff'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Select at least one time entry'; end if;
  perform pg_advisory_xact_lock(hashtext('bill:' || mid::text))
  from (select distinct matter_id as mid from time_entries where id = any(p_ids)
        union select p_extra_matter where p_extra_matter is not null order by 1) q;
  perform 1 from time_entries where id = any(p_ids) for update;
  select count(*) into n from time_entries where id = any(p_ids);
  if n <> (select count(distinct x) from unnest(p_ids) x) then raise exception 'Some selected time entries were not found'; end if;
  for r in select * from time_entries where id = any(p_ids) order by work_date, id loop
    if r.status in ('billed', 'written_off') or r.invoice_id is not null then
      raise exception 'Time on % is % and cannot be changed here', to_char(r.work_date, 'DD/MM/YYYY'),
        case when r.status = 'written_off' then 'written off' else 'on an invoice' end;
    end if;
    if r.status = 'draft' and r.staff_id <> me and not can('others_time') then
      raise exception 'You do not have permission to change other people''s time';
    end if;
    if r.status = 'posted' and not can_bill('prepare') then
      raise exception 'You do not have permission to change posted time (needs billing prepare)';
    end if;
    return next r;
  end loop;
end $$;
revoke execute on function matter_view_lock_time(uuid[], uuid) from public, anon, authenticated;

-- Move time entries to another (not closed) matter. Returns the number moved.
create function move_time_entries(p_ids uuid[], p_matter_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare target matters; prev text; n int;
begin
  select * into target from matters where id = p_matter_id;
  if target.id is null then raise exception 'No such matter'; end if;
  if target.status = 'closed' then raise exception 'Matter % is closed', target.number; end if;
  if exists (select 1 from time_entries where id = any(p_ids) and matter_id = p_matter_id) then
    raise exception 'Some selected time is already on matter %', target.number;
  end if;
  perform 1 from matter_view_lock_time(p_ids, p_matter_id);
  prev := billing_flag('on');
  update time_entries t
     set matter_id = p_matter_id,
         rate = coalesce((select r.rate from matter_rates r where r.matter_id = p_matter_id and r.staff_id = t.staff_id), t.rate)
   where t.id = any(p_ids);
  get diagnostics n = row_count;
  perform billing_flag(prev);
  return n;
end $$;
revoke execute on function move_time_entries(uuid[], uuid) from public, anon;
grant execute on function move_time_entries(uuid[], uuid) to authenticated;

-- Return posted, unbilled time to draft so it can be edited or deleted. Returns the number reverted.
-- Time with a write-down or write-up is refused: undo the adjustment first.
create function revert_time_to_draft(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare prev text; n int;
begin
  perform 1 from matter_view_lock_time(p_ids);
  if exists (select 1 from time_entries where id = any(p_ids) and status <> 'posted') then
    raise exception 'Only posted time can be returned to draft';
  end if;
  if exists (select 1 from wip_adjustments where time_entry_id = any(p_ids)) then
    raise exception 'Some selected time has been written down or up; undo the adjustment first';
  end if;
  prev := billing_flag('on');
  update time_entries set status = 'draft' where id = any(p_ids) and status = 'posted' and invoice_id is null;
  get diagnostics n = row_count;
  perform billing_flag(prev);
  return n;
end $$;
revoke execute on function revert_time_to_draft(uuid[]) from public, anon;
grant execute on function revert_time_to_draft(uuid[]) to authenticated;
