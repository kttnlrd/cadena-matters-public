-- Wave 1 follow-ups found while building the screens.

-- Anyone who can prepare bills can correct an unbilled disbursement (the guard still blocks billed ones).
drop policy disb_update on disbursements;
create policy disb_update on disbursements for update to authenticated using (can_bill('prepare'));

-- Matter-level WIP summary for the billing worklist, net of write-downs/ups.
create view matter_wip_summary with (security_invoker = true) as
select m.id as matter_id, m.number, m.title, m.status, m.client_id, m.responsible_id,
       coalesce(sum(w.net) filter (where w.kind = 'time'), 0)         as unbilled_time,
       coalesce(sum(w.net) filter (where w.kind = 'disbursement'), 0) as unbilled_disbursements,
       coalesce(sum(w.net), 0)                                        as unbilled_total,
       min(w.item_date)                                               as oldest_wip
from matters m
join wip_items w on w.matter_id = m.id and w.status = 'posted' and w.billable and w.invoice_id is null
group by m.id;
