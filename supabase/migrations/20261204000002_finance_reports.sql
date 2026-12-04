-- Finance reports. Read-only functions; each refuses callers without the finance permission
-- (except the per-person fee earner report for the caller's own staff id).
-- Definitions used throughout:
--   chargeable time   = billable entry whose work type is chargeable (no work type counts as chargeable);
--   working day       = Monday to Friday not inside the person's staff_leave;
--   capacity          = working days x target_hours_per_day, for active admin and fee earner staff;
--   billed            = fees on posted invoices by invoice_date (void invoices excluded);
--   collected         = payments by paid_on (trust payments included);
--   realisation %     = amount billed for time / recorded value of that same time, for invoices dated in the range.

create function fin_guard() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not can('finance') then raise exception 'You do not have permission to view firm figures'; end if;
end $$;

-- Working days (Mon-Fri, outside leave) for one person over an inclusive range.
create function fin_working_days(p_staff uuid, p_from date, p_to date) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int
  from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(d)
  where extract(isodow from g.d) <= 5
    and not exists (select 1 from staff_leave l where l.staff_id = p_staff and g.d::date between l.starts_on and l.ends_on)
$$;
revoke execute on function fin_working_days(uuid, date, date) from public, anon, authenticated;

-- 1. Firm productivity by week or month.
create function fin_productivity(p_from date, p_to date, p_bucket text default 'week')
returns table (period_from date, period_to date, chargeable_minutes bigint, nonchargeable_minutes bigint,
               recorded_value numeric, billed numeric, collected numeric, capacity_hours numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  if p_bucket not in ('week', 'month') then raise exception 'Bucket must be week or month'; end if;
  return query
  with b as (
    select g.d::date as s, ((g.d + ('1 ' || p_bucket)::interval)::date - 1) as e
    from generate_series(date_trunc(p_bucket, p_from::timestamp), p_to::timestamp, ('1 ' || p_bucket)::interval) g(d)
  ), c as (select greatest(s, p_from) as f, least(e, p_to) as t from b)
  select c.f, c.t,
    coalesce((select sum(te.minutes) from time_entries te left join work_types wt on wt.code = te.work_type
              where te.work_date between c.f and c.t and te.billable and coalesce(wt.chargeable, true)), 0)::bigint,
    coalesce((select sum(te.minutes) from time_entries te left join work_types wt on wt.code = te.work_type
              where te.work_date between c.f and c.t and not (te.billable and coalesce(wt.chargeable, true))), 0)::bigint,
    coalesce((select sum(te.amount) from time_entries te left join work_types wt on wt.code = te.work_type
              where te.work_date between c.f and c.t and te.billable and coalesce(wt.chargeable, true)), 0),
    coalesce((select sum(i.fees_ex_gst) from invoices i where i.status = 'posted' and i.invoice_date between c.f and c.t), 0),
    coalesce((select sum(p.amount) from payments p where p.paid_on between c.f and c.t), 0),
    coalesce((select sum(fin_working_days(s.id, c.f, c.t) * s.target_hours_per_day) from staff s
              where s.active and s.role in ('admin', 'fee_earner')), 0)
  from c order by c.f;
end $$;

-- 1b. Hours and value by work type.
create function fin_work_types(p_from date, p_to date)
returns table (work_type text, name text, chargeable boolean, minutes bigint, value numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  select coalesce(te.work_type, '-'), coalesce(wt.name, 'No work type'), coalesce(wt.chargeable, true),
         sum(te.minutes)::bigint, sum(te.amount)
  from time_entries te left join work_types wt on wt.code = te.work_type
  where te.work_date between p_from and p_to
  group by te.work_type, wt.name, wt.chargeable
  order by 4 desc;
end $$;

-- 2. Fee earners. p_staff limits to one person (allowed for the caller's own id without finance).
create function fin_fee_earners(p_from date, p_to date, p_staff uuid default null)
returns table (staff_id uuid, display_name text, initials text, role text, working_days integer, target_hours numeric,
               chargeable_minutes bigint, nonchargeable_minutes bigint, utilisation_pct numeric,
               recorded_value numeric, billed_recorded numeric, billed_value numeric, realisation_pct numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not can('finance') and (p_staff is null or p_staff is distinct from current_staff_id()) then
    raise exception 'You do not have permission to view firm figures';
  end if;
  return query
  with t as (
    select te.staff_id,
      sum(te.minutes) filter (where te.billable and coalesce(wt.chargeable, true)) as chm,
      sum(te.minutes) filter (where not (te.billable and coalesce(wt.chargeable, true))) as nchm,
      sum(te.amount) filter (where te.billable and coalesce(wt.chargeable, true)) as val
    from time_entries te left join work_types wt on wt.code = te.work_type
    where te.work_date between p_from and p_to group by te.staff_id
  ), bl as (
    select te.staff_id, sum(l.amount_ex_gst) as billed, sum(te.amount) as rec
    from invoice_lines l join invoices i on i.id = l.invoice_id and i.status = 'posted'
         join time_entries te on te.id = l.time_entry_id
    where i.invoice_date between p_from and p_to group by te.staff_id
  ), w as (
    select s.id as sid, fin_working_days(s.id, p_from, p_to) as wd, s.target_hours_per_day as th from staff s
  )
  select s.id, s.display_name, s.initials, s.role::text, w.wd, w.wd * w.th,
         coalesce(t.chm, 0)::bigint, coalesce(t.nchm, 0)::bigint,
         case when w.wd * w.th > 0 then round(coalesce(t.chm, 0) / 60.0 / (w.wd * w.th) * 100, 1) end,
         coalesce(t.val, 0), coalesce(bl.rec, 0), coalesce(bl.billed, 0),
         case when coalesce(bl.rec, 0) > 0 then round(bl.billed / bl.rec * 100, 1) end
  from staff s join w on w.sid = s.id left join t on t.staff_id = s.id left join bl on bl.staff_id = s.id
  where (p_staff is null or s.id = p_staff)
    and ((s.active and s.role in ('admin', 'fee_earner')) or t.staff_id is not null or bl.staff_id is not null)
  order by s.display_name;
end $$;

-- 3. Billing target, financial year (1 July - 30 June) to date, pro rata by calendar days.
create function fin_billing_target(p_as_at date default current_date)
returns table (row_kind text, staff_id uuid, display_name text, annual_target numeric, pro_rata_target numeric,
               billed_ytd numeric, variance numeric, pct_of_target numeric, fy_start date, fy_end date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_start date := make_date(extract(year from p_as_at)::int - case when extract(month from p_as_at) < 7 then 1 else 0 end, 7, 1);
  v_end date := (v_start + interval '1 year')::date - 1;
  v_frac numeric := (p_as_at - v_start + 1)::numeric / (v_end - v_start + 1);
begin
  perform fin_guard();
  return query
  with bl as (
    select te.staff_id, sum(l.amount_ex_gst) as billed
    from invoice_lines l join invoices i on i.id = l.invoice_id and i.status = 'posted'
         join time_entries te on te.id = l.time_entry_id
    where i.invoice_date between v_start and p_as_at group by te.staff_id
  ), persons as (
    select s.id as pid, s.display_name as pname, coalesce(s.billing_target_annual, 0) as annual, coalesce(bl.billed, 0) as billed
    from staff s left join bl on bl.staff_id = s.id
    where (s.active and s.role in ('admin', 'fee_earner')) or bl.staff_id is not null
  ), firm as (
    select coalesce(sum(i.fees_ex_gst), 0) as billed from invoices i
    where i.status = 'posted' and i.invoice_date between v_start and p_as_at
  ), allrows as (
    select 'person'::text as k, p.pid as sid, p.pname as nm, p.annual as a, p.billed as b, 1 as ord from persons p
    union all
    select 'unattributed', null::uuid, 'Fixed fees and unattributed', 0::numeric,
           (select billed from firm) - (select coalesce(sum(billed), 0) from persons), 2
    union all
    select 'firm', null::uuid, 'Firm total', (select coalesce(sum(annual), 0) from persons), (select billed from firm), 3
  )
  select r.k, r.sid, r.nm, r.a, round(r.a * v_frac, 2), r.b, r.b - round(r.a * v_frac, 2),
         case when r.a > 0 then round(r.b / (r.a * v_frac) * 100, 1) end, v_start, v_end
  from allrows r order by r.ord, r.nm;
end $$;

-- 4. Debtors as at a date, per invoice. Past due is measured from due_date.
create function fin_debtors(p_as_at date default current_date)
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
    where i.status = 'posted' and i.invoice_date <= p_as_at
  ), y as (select x.*, x.itotal - x.ipaid as iowing, (p_as_at - x.ddate) as dpd from x)
  select y.iid, y.inum, y.cid, y.cname, y.mid, y.mno, y.idate, y.ddate, y.itotal, y.ipaid, y.iowing, y.dpd,
         case when y.dpd <= 0 then y.iowing else 0 end,
         case when y.dpd between 1 and 30 then y.iowing else 0 end,
         case when y.dpd between 31 and 60 then y.iowing else 0 end,
         case when y.dpd between 61 and 90 then y.iowing else 0 end,
         case when y.dpd > 90 then y.iowing else 0 end
  from y where y.iowing > 0 order by y.cname, y.idate, y.inum;
end $$;

create function fin_debtors_by_client(p_as_at date default current_date)
returns table (client_id uuid, client_name text, invoices bigint, owing numeric, current_amt numeric,
               d1_30 numeric, d31_60 numeric, d61_90 numeric, d90_plus numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  select d.client_id, d.client_name, count(*), sum(d.owing), sum(d.current_amt), sum(d.d1_30), sum(d.d31_60),
         sum(d.d61_90), sum(d.d90_plus)
  from fin_debtors(p_as_at) d group by d.client_id, d.client_name order by d.client_name;
end $$;

-- 5. WIP and trust per open (not closed) matter, as of now.
create function fin_wip_trust()
returns table (matter_id uuid, matter_number text, title text, client_name text, status text, wip numeric,
               draft_amount numeric, owing numeric, trust_balance numeric, trust_covers boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  with r as (
    select m.id as mid, m.number as mno, m.title as mtitle, c.name as cname, m.status::text as mstatus,
      coalesce((select sum(w.net) from wip_items w where w.matter_id = m.id and w.status = 'posted' and w.billable and w.invoice_id is null), 0) as wip,
      coalesce((select sum(i.total) from invoices i where i.matter_id = m.id and i.status = 'draft'), 0) as dr,
      coalesce((select sum(i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id), 0))
                from invoices i where i.matter_id = m.id and i.status = 'posted'), 0) as ow,
      coalesce((select sum(b.balance) from trust_matter_balances b where b.matter_id = m.id), 0) as tr
    from matters m join clients c on c.id = m.client_id where m.status <> 'closed'
  )
  select r.mid, r.mno, r.mtitle, r.cname, r.mstatus, r.wip, r.dr, r.ow, r.tr, r.tr >= r.wip + r.ow
  from r order by r.mno;
end $$;

-- 6. Realisation. Basis: time lines on posted invoices dated in the range. Collected is each line's
-- ex-GST share of the payments received on its invoice. Write downs/ups are adjustments made in the range.
create function fin_realisation_matters(p_from date, p_to date)
returns table (matter_id uuid, matter_number text, title text, client_name text, recorded numeric, billed numeric,
               collected numeric, write_downs numeric, write_ups numeric, realisation_pct numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  with rl as (
    select te.matter_id as mid, sum(te.amount) as rec, sum(l.amount_ex_gst) as bld,
           sum(l.amount_ex_gst * coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id), 0) / nullif(i.total, 0)) as coll
    from invoice_lines l join invoices i on i.id = l.invoice_id and i.status = 'posted'
         join time_entries te on te.id = l.time_entry_id
    where i.invoice_date between p_from and p_to group by te.matter_id
  ), ad as (
    select coalesce(t.matter_id, d.matter_id) as mid,
           sum(a.amount) filter (where a.amount < 0) as dn, sum(a.amount) filter (where a.amount > 0) as up
    from wip_adjustments a left join time_entries t on t.id = a.time_entry_id left join disbursements d on d.id = a.disbursement_id
    where a.created_at::date between p_from and p_to group by 1
  )
  select m.id, m.number, m.title, c.name, coalesce(rl.rec, 0), coalesce(rl.bld, 0), round(coalesce(rl.coll, 0), 2),
         coalesce(ad.dn, 0), coalesce(ad.up, 0),
         case when coalesce(rl.rec, 0) > 0 then round(rl.bld / rl.rec * 100, 1) end
  from matters m join clients c on c.id = m.client_id left join rl on rl.mid = m.id left join ad on ad.mid = m.id
  where rl.mid is not null or ad.mid is not null
  order by m.number;
end $$;

create function fin_realisation_staff(p_from date, p_to date)
returns table (staff_id uuid, display_name text, recorded numeric, billed numeric, collected numeric,
               write_downs numeric, write_ups numeric, realisation_pct numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  with rl as (
    select te.staff_id as sid, sum(te.amount) as rec, sum(l.amount_ex_gst) as bld,
           sum(l.amount_ex_gst * coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id), 0) / nullif(i.total, 0)) as coll
    from invoice_lines l join invoices i on i.id = l.invoice_id and i.status = 'posted'
         join time_entries te on te.id = l.time_entry_id
    where i.invoice_date between p_from and p_to group by te.staff_id
  ), ad as (
    select t.staff_id as sid, sum(a.amount) filter (where a.amount < 0) as dn, sum(a.amount) filter (where a.amount > 0) as up
    from wip_adjustments a join time_entries t on t.id = a.time_entry_id
    where a.created_at::date between p_from and p_to group by t.staff_id
  )
  select s.id, s.display_name, coalesce(rl.rec, 0), coalesce(rl.bld, 0), round(coalesce(rl.coll, 0), 2),
         coalesce(ad.dn, 0), coalesce(ad.up, 0),
         case when coalesce(rl.rec, 0) > 0 then round(rl.bld / rl.rec * 100, 1) end
  from staff s left join rl on rl.sid = s.id left join ad on ad.sid = s.id
  where rl.sid is not null or ad.sid is not null
  order by s.display_name;
end $$;

-- 7. Invoices posted (and voided) and receipts, by date.
create function fin_invoices(p_from date, p_to date)
returns table (invoice_id uuid, number text, invoice_date date, due_date date, client_name text, matter_id uuid,
               matter_number text, fees_ex_gst numeric, disb_ex_gst numeric, gst numeric, total numeric, status text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  select i.id, i.number, i.invoice_date, i.due_date, c.name, m.id, m.number, i.fees_ex_gst, i.disb_ex_gst, i.gst, i.total, i.status
  from invoices i join clients c on c.id = i.client_id join matters m on m.id = i.matter_id
  where i.status in ('posted', 'void') and i.invoice_date between p_from and p_to
  order by i.number;
end $$;

create function fin_receipts(p_from date, p_to date)
returns table (payment_id uuid, paid_on date, invoice_id uuid, invoice_number text, client_name text, matter_id uuid,
               matter_number text, method text, reference text, amount numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform fin_guard();
  return query
  select p.id, p.paid_on, i.id, i.number, c.name, m.id, m.number, p.method, p.reference, p.amount
  from payments p join invoices i on i.id = p.invoice_id join clients c on c.id = i.client_id join matters m on m.id = i.matter_id
  where p.paid_on between p_from and p_to
  order by p.paid_on, i.number;
end $$;

-- 8. Weekly report for the week containing p_week (Monday to Sunday).
create function fin_weekly_grid(p_week date)
returns table (staff_id uuid, display_name text, work_date date, minutes bigint, value numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare w date := date_trunc('week', p_week::timestamp)::date;
begin
  perform fin_guard();
  return query
  select s.id, s.display_name, te.work_date, sum(te.minutes)::bigint, sum(te.amount)
  from time_entries te join staff s on s.id = te.staff_id
  where te.work_date between w and w + 6
  group by s.id, s.display_name, te.work_date
  order by s.display_name, te.work_date;
end $$;

create function fin_weekly_summary(p_week date)
returns table (week_start date, value_recorded numeric, invoices_posted bigint, invoices_fees numeric, invoices_total numeric,
               cash_received numeric, matters_opened bigint, trust_in numeric, trust_out numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare w date := date_trunc('week', p_week::timestamp)::date;
begin
  perform fin_guard();
  return query
  select w,
    coalesce((select sum(te.amount) from time_entries te left join work_types wt on wt.code = te.work_type
              where te.work_date between w and w + 6 and te.billable and coalesce(wt.chargeable, true)), 0),
    (select count(*) from invoices i where i.status = 'posted' and i.invoice_date between w and w + 6),
    coalesce((select sum(i.fees_ex_gst) from invoices i where i.status = 'posted' and i.invoice_date between w and w + 6), 0),
    coalesce((select sum(i.total) from invoices i where i.status = 'posted' and i.invoice_date between w and w + 6), 0),
    coalesce((select sum(p.amount) from payments p where p.paid_on between w and w + 6), 0),
    (select count(*) from matters m where m.opened_on between w and w + 6),
    coalesce((select sum(e.amount) from trust_entries e join trust_transactions x on x.id = e.transaction_id
              where x.txn_date between w and w + 6 and x.kind <> 'inter_matter_transfer' and e.amount > 0), 0),
    coalesce((select -sum(e.amount) from trust_entries e join trust_transactions x on x.id = e.transaction_id
              where x.txn_date between w and w + 6 and x.kind <> 'inter_matter_transfer' and e.amount < 0), 0);
end $$;
