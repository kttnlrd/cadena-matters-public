-- A matter can't be closed while it holds trust money, unbilled WIP, draft time or a draft invoice.
-- Outstanding debtors don't block closing: the invoice stays collectable.

create function matter_close_blockers(p_matter_id uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when coalesce((select balance from trust_matter_balances where matter_id = p_matter_id), 0) <> 0
         then 'trust balance of ' || (select balance from trust_matter_balances where matter_id = p_matter_id)::text end,
    case when exists (select 1 from wip_items where matter_id = p_matter_id and status = 'posted'
                        and billable and invoice_id is null and net <> 0)
         then 'unbilled WIP' end,
    case when exists (select 1 from time_entries where matter_id = p_matter_id and status = 'draft')
         then 'draft time entries' end,
    case when exists (select 1 from invoices where matter_id = p_matter_id and status = 'draft')
         then 'a draft invoice' end
  ], null)
$$;

create function matter_close_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare b text[];
begin
  if new.status = 'closed' and old.status <> 'closed' then
    b := matter_close_blockers(new.id);
    if cardinality(b) > 0 then
      raise exception 'Matter % cannot be closed: it has %', new.number, array_to_string(b, ', ');
    end if;
  end if;
  return new;
end $$;
create trigger matter_close_guard before update of status on matters
  for each row execute function matter_close_guard();
