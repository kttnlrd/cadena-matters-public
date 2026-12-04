/* eslint-disable @typescript-eslint/no-explicit-any */
// Money views: the matter view's summary and ledger, the billing worklist / WIP page (finance/wip), invoices and receipts
// (finance/billing) and debtors. All figures come from our tables (wip_items, billing_worklist, invoices, payments, trust).
import { fail, must, num, round2, type Ctx, type Router } from './core'
import { allMatters, canBill, matterByNumber, supabase, today, whoami } from './session'
import { cxEstimate, type WipRow } from './billshapes'
import { cxMatter } from './shapes'
import { statsRoutes } from './stats'
import { disbRoutes } from './disb'

const now = () => Math.floor(Date.now() / 1000)
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
/** 0-30, 31-60, 61-90, over 90 days old. */
export const bucketOf = (days: number) => (days > 90 ? 3 : days > 60 ? 2 : days > 30 ? 1 : 0)

async function all<T>(q: () => any, page = 1000): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += page) {
    const rows = must(await q().range(from, from + page - 1)) as T[]
    out.push(...rows)
    if (rows.length < page) return out
  }
}

// ---------------------------------------------------------------- finance/matter (matter view)
async function financeMatter(c: Ctx) {
  const part = c.q('part')
  if (part !== 'summary' && part !== 'ledger') fail(400, 'part must be summary or ledger.')
  const n = c.q('number').trim()
  if (!n) fail(400, 'Which matter?')
  if (c.q('cached') === '1') return { cached: false } // nothing is kept on this computer: the screen reads it fresh next
  const w = await whoami()
  const m = await matterByNumber(n)
  const billRead = canBill(w.perms, 'read')
  if (part === 'ledger') return billRead ? ledger(m) : { ledgerAvailable: false, finance: false }
  const unavailable: string[] = []
  const [wip, trustRows, invs] = await Promise.all([
    must(await supabase.from('wip_items').select('net, status, billable, invoice_id').eq('matter_id', m.id)) as any[],
    must(await supabase.from('trust_matter_ledger').select('*').eq('matter_id', m.id).order('txn_date').order('txn_no')) as any[],
    billRead ? must(await supabase.from('invoice_balances').select('invoice_id, status, total, paid, owing').eq('matter_id', m.id)) as any[] : null,
  ])
  if (!billRead) unavailable.push('balances', 'estimate')
  const sums = billRead ? must(await supabase.from('invoices').select('status, fees_ex_gst, disb_ex_gst').eq('matter_id', m.id)) as any[] : []
  const openWip = round2(wip.filter((r) => r.status === 'posted' && r.billable && !r.invoice_id).reduce((s, r) => s + num(r.net), 0))
  const draftEx = round2(sums.filter((i) => i.status === 'draft').reduce((s, i) => s + num(i.fees_ex_gst) + num(i.disb_ex_gst), 0))
  const invoicedEx = round2(sums.filter((i) => i.status === 'posted').reduce((s, i) => s + num(i.fees_ex_gst) + num(i.disb_ex_gst), 0))
  const trust = round2(trustRows.reduce((s, r) => s + num(r.amount), 0))
  const posted = (invs ?? []).filter((i) => i.status === 'posted')
  const owing = round2(posted.reduce((s, i) => s + num(i.owing), 0))
  const paid = round2(posted.reduce((s, i) => s + num(i.paid), 0))
  const est = num(m.estimate_amount)
  const used = round2(openWip + draftEx + invoicedEx)
  return {
    matter: cxMatter(m),
    balances: billRead ? { matterNumber: m.number, outstandingBalance: owing, wipBalance: openWip, trustBalancePosting: trust, trustBalanceClearing: null, controlledMoneyBalancePosting: null } : null,
    estimate: billRead && est > 0 ? {
      matterNumber: m.number, estimatedTimeAmount: null, estimatedDisbursementAmount: null, estimatedTotal: est,
      wipAmount: openWip, draftInvoiceAmount: draftEx, invoicedAmount: invoicedEx, paidAmount: paid, actualTotal: used,
      varianceAmount: round2(est - used), variancePercent: Math.round((est - used) / est * 1000) / 10, remainingBudget: round2(est - used),
    } : null,
    estimateNow: billRead ? cxEstimate(est, openWip, draftEx, invoicedEx) : null,
    trustEntries: trustLedger(trustRows, m.number),
    wipFromEntries: null,
    unavailable,
    today: today(),
    fetchedAt: now(),
    finance: billRead,
  }
}

const TRUST_KIND: Record<string, string> = {
  receipt: 'Receipt', withdrawal: 'Withdrawal', transfer_to_office: 'Transfer to office', inter_matter_transfer: 'Transfer', reversal: 'Reversal',
}

/** The matter's trust ledger, newest first, with the running balance (across all trust accounts). */
export function trustLedger(rows: any[], matterNumber: string) {
  let bal = 0
  return rows.map((r) => {
    bal = round2(bal + num(r.amount))
    return {
      entryNo: r.txn_no, matterNumber, postingDate: r.txn_date, documentType: TRUST_KIND[r.kind] ?? r.kind,
      documentNo: r.receipt_no ?? String(r.txn_no), description: r.description || r.counterparty || '', amount: num(r.amount),
      cancelled: false, runningBalance: bal,
    }
  }).reverse()
}

/** Invoices (posted; drafts and voided ones left out) and payments on the matter, as CadenaX's customer-ledger view. */
async function ledger(m: any) {
  const invs = must(await supabase.from('invoice_balances').select('*').eq('matter_id', m.id).eq('status', 'posted')) as any[]
  const ex = must(await supabase.from('invoices').select('id, fees_ex_gst, disb_ex_gst, notes').eq('matter_id', m.id).eq('status', 'posted')) as any[]
  const pays = invs.length ? must(await supabase.from('payments').select('*').in('invoice_id', invs.map((i) => i.invoice_id)).order('paid_on')) as any[] : []
  const t = today()
  const docs = invs.map((i) => {
    const x = ex.find((e) => e.id === i.invoice_id)
    return {
      entry: i.number, type: 'Invoice', number: i.number ?? '', externalNumber: '', description: '',
      customerNumber: m.clients?.number ?? '', customerName: m.clients?.name ?? '', matterNumber: m.number, matterName: '',
      date: i.invoice_date ?? '', posted: i.invoice_date ?? '', dueDate: i.due_date ?? '',
      amount: num(i.total), exGst: x ? round2(num(x.fees_ex_gst) + num(x.disb_ex_gst)) : null, outstanding: num(i.owing), source: '',
      paid: num(i.paid), received: num(i.paid), invoiceId: i.invoice_id,
    }
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const overdue = docs.filter((d) => d.outstanding > 0.005 && d.dueDate && d.dueDate < t).map((d) => daysBetween(d.dueDate, t))
  const last = docs.map((d) => d.date).filter(Boolean).sort().pop() ?? ''
  return {
    ledgerAvailable: true, finance: true, fetchedAt: now(),
    invoicesOutstanding: round2(docs.reduce((s, d) => s + d.outstanding, 0)),
    clientUnlinkedOutstanding: 0, clientUnlinked: [],
    invoicedTotal: round2(docs.reduce((s, d) => s + d.amount, 0)), creditedTotal: 0,
    paidTotal: round2(pays.reduce((s, p) => s + num(p.amount), 0)),
    payments: pays.map((p) => ({ date: p.paid_on, entry: invs.find((i) => i.invoice_id === p.invoice_id)?.number ?? '', invoice: invs.find((i) => i.invoice_id === p.invoice_id)?.number ?? '',
      payment: p.reference || p.method, amount: num(p.amount) })),
    lastInvoiceDate: last, daysSinceInvoice: last ? daysBetween(last, t) : null,
    oldestOverdueDays: overdue.length ? Math.max(...overdue) : null,
    invoices: docs,
  }
}

// ---------------------------------------------------------------- finance/wip (billing worklist and WIP page)
async function financeWip(c: Ctx) {
  if (c.q('cached') === '1') return { cached: false }
  const w = await whoami()
  const t = today()
  const [list, matters, wip, drafts, owing] = await Promise.all([
    must(await supabase.from('billing_worklist').select('*').limit(10000)) as any[],
    allMatters(true),
    all<WipRow>(() => supabase.from('wip_items').select('kind, id, matter_id, staff_id, item_date, minutes, description, net, status, billable, invoice_id').eq('status', 'posted').eq('billable', true).is('invoice_id', null)),
    all<any>(() => supabase.from('time_entries').select('id, matter_id, staff_id, work_date, minutes, amount, billable, narration').eq('status', 'draft')),
    canBill(w.perms, 'read') ? all<any>(() => supabase.from('invoice_balances').select('matter_id, owing, status').eq('status', 'posted')) : Promise.resolve(null),
  ])
  const staff = must(await supabase.from('staff').select('id, initials, display_name')) as any[]
  const owingBy = new Map<string, number>()
  for (const o of owing ?? []) owingBy.set(o.matter_id, round2((owingBy.get(o.matter_id) ?? 0) + num(o.owing)))
  const rows = list.map((r) => {
    const m = matters.find((x) => x.id === r.matter_id)
    const mine = wip.filter((x) => x.matter_id === r.matter_id)
    const buckets = [0, 0, 0, 0]
    for (const x of mine) buckets[bucketOf(daysBetween(x.item_date, t))] += num(x.net)
    const usedPct = r.estimate_used_pct === null ? null : num(r.estimate_used_pct)
    const d = drafts.filter((x) => x.matter_id === r.matter_id).map((x) => x.work_date).sort()
    return {
      number: r.number, description: r.title, customerName: m?.clients?.name ?? '', managerName: m?.responsible?.display_name ?? '',
      assignedName: m?.responsible?.display_name ?? '', status: m ? cxMatter(m).status : r.status,
      wip: round2(num(r.posted_time) + num(r.posted_disb)), wipHours: round2(num(r.posted_minutes) / 60), unpostedHours: round2(num(r.draft_minutes) / 60),
      trust: num(r.trust_held), trustClearing: null, outstanding: owingBy.get(r.matter_id) ?? 0,
      estimate: r.estimate_amount === null ? null : num(r.estimate_amount),
      actual: round2(num(r.posted_time) + num(r.posted_disb) + num(r.draft_invoice_ex_gst) + num(r.invoiced_ex_gst)),
      usedPct, alert: usedPct === null ? null : usedPct >= 100 ? 100 : usedPct >= 90 ? 90 : usedPct >= 75 ? 75 : null,
      drafts: num(r.draft_invoices), draftAmount: num(r.draft_invoice_ex_gst),
      unposted: num(r.draft_value), unpostedOldest: d[0] ?? '', oldest: r.oldest_wip ?? '', buckets: buckets.map(round2),
      notes: r.notes ?? '', openNotes: num(r.open_notes),
    }
  }).sort((a, b) => b.wip - a.wip)
  const name = (id: string) => staff.find((s) => s.id === id)?.display_name ?? ''
  const ini = (id: string) => staff.find((s) => s.id === id)?.initials ?? ''
  const buckets = [0, 0, 0, 0]
  for (const x of wip) buckets[bucketOf(daysBetween(x.item_date, t))] += num(x.net)
  const clients = new Map<string, any>()
  for (const r of rows) {
    const k = r.customerName
    const v = clients.get(k) ?? { name: k, wip: 0, trust: 0, outstanding: 0, matters: 0 }
    v.wip = round2(v.wip + r.wip); v.trust = round2(v.trust + r.trust); v.outstanding = round2(v.outstanding + r.outstanding); v.matters++
    clients.set(k, v)
  }
  const earners = new Map<string, any>()
  for (const x of wip) {
    const k = x.staff_id ?? ''
    const v = earners.get(k) ?? { number: ini(k), name: name(k), wip: 0, buckets: [0, 0, 0, 0] }
    v.wip = round2(v.wip + num(x.net)); v.buckets[bucketOf(daysBetween(x.item_date, t))] = round2(v.buckets[bucketOf(daysBetween(x.item_date, t))] + num(x.net))
    earners.set(k, v)
  }
  const byEarner = new Map<string, any>()
  for (const d of drafts) {
    const v = byEarner.get(d.staff_id) ?? { number: ini(d.staff_id), name: name(d.staff_id), draft: 0, pending: 0, hours: 0, entries: 0, oldest: d.work_date, olderThanWeek: 0 }
    const over = daysBetween(d.work_date, t) > 7
    v.draft = round2(v.draft + (d.billable ? num(d.amount) : 0)); v.hours = round2(v.hours + d.minutes / 60); v.entries++
    if (d.work_date < v.oldest) v.oldest = d.work_date
    if (over) v.olderThanWeek = round2(v.olderThanWeek + (d.billable ? num(d.amount) : 0))
    byEarner.set(d.staff_id, v)
  }
  const mOf = (id: string) => matters.find((x) => x.id === id)
  const withEntries = c.q('entries') === '1'
  return {
    today: t,
    wip: round2(rows.reduce((s, r) => s + r.wip, 0)),
    trust: round2(rows.reduce((s, r) => s + r.trust, 0)), trustClearing: null,
    outstanding: round2(rows.reduce((s, r) => s + r.outstanding, 0)),
    bucketLabels: ['0-30 days', '31-60 days', '61-90 days', 'Over 90 days'], buckets: buckets.map(round2),
    entriesTotal: round2(wip.reduce((s, x) => s + num(x.net), 0)),
    overBudget: rows.filter((r) => (r.usedPct ?? 0) >= 100).length, nearBudget: rows.filter((r) => (r.usedPct ?? 0) >= 75).length,
    matters: rows, clients: [...clients.values()].sort((a, b) => b.wip - a.wip), earners: [...earners.values()].sort((a, b) => b.wip - a.wip),
    ...(withEntries ? {
      entries: wip.map((x) => {
        const m = mOf(x.matter_id)
        return { date: x.item_date, matterNumber: m?.number ?? '', matterName: m?.title ?? '', customerName: m?.clients?.name ?? '', resourceName: name(x.staff_id ?? ''),
          description: x.description, type: x.kind === 'time' ? 'Time' : 'Disbursement', quantity: x.kind === 'time' ? round2(num(x.minutes) / 60) : null,
          amount: num(x.net), billable: true, bucket: bucketOf(daysBetween(x.item_date, t)) }
      }).sort((a, b) => (a.date < b.date ? 1 : -1)),
    } : {}),
    unposted: {
      draft: round2(drafts.reduce((s, d) => s + (d.billable ? num(d.amount) : 0), 0)), pending: 0,
      hours: round2(drafts.reduce((s, d) => s + d.minutes / 60, 0)),
      olderThanWeek: round2(drafts.filter((d) => daysBetween(d.work_date, t) > 7).reduce((s, d) => s + (d.billable ? num(d.amount) : 0), 0)),
      byEarner: [...byEarner.values()],
      ...(withEntries ? {
        entries: drafts.map((d) => {
          const m = mOf(d.matter_id)
          return { date: d.work_date, resourceName: name(d.staff_id), matterNumber: m?.number ?? '', matterName: m?.title ?? '', customerName: m?.clients?.name ?? '',
            description: d.narration, status: 'Draft', hours: round2(d.minutes / 60), amount: num(d.amount), overWeek: daysBetween(d.work_date, t) > 7 }
        }).sort((a, b) => (a.date < b.date ? -1 : 1)),
      } : {}),
    },
    draftsAvailable: canBill(w.perms, 'read'), balancesAvailable: true, ledgerAvailable: canBill(w.perms, 'read'), ledgerCached: false,
    estimatesAvailable: true, unpostedAvailable: true,
    fetchedAt: now(), finance: w.perms.finance,
  }
}

// ---------------------------------------------------------------- finance/billing (invoices and receipts by month)
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++ } }
  return out
}

async function financeBilling(c: Ctx) {
  const w = await whoami()
  if (!canBill(w.perms, 'read') && !w.perms.finance) fail(403, "You don't have permission to see finance figures.")
  const d = new Date(), cur = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  const to = c.q('to') || cur
  const back = new Date(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 12, 1)
  const from = c.q('from') || `${back.getFullYear()}-${String(back.getMonth() + 1).padStart(2, '0')}`
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || from > to || monthsBetween(from, to).length > 241) fail(400, 'Bad month.')
  const months = monthsBetween(from, to)
  const start = `${from}-01`, endD = new Date(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0), end = today(endD)
  const [invs, pays, matters] = await Promise.all([
    all<any>(() => supabase.from('invoice_balances').select('*').eq('status', 'posted').gte('invoice_date', start).lte('invoice_date', end)),
    all<any>(() => supabase.from('payments').select('*, invoices(number, matter_id)').gte('paid_on', start).lte('paid_on', end)),
    allMatters(),
  ])
  const mOf = (id: string) => matters.find((m) => m.id === id)
  const docs = [
    ...invs.map((i) => {
      const m = mOf(i.matter_id)
      return { entry: i.number, type: 'Invoice', number: i.number ?? '', externalNumber: '', description: '', customerNumber: m?.clients?.number ?? '',
        customerName: m?.clients?.name ?? '', matterNumber: m?.number ?? '', matterName: m?.title ?? '', date: i.invoice_date, posted: i.invoice_date,
        dueDate: i.due_date ?? '', amount: num(i.total), exGst: null, outstanding: num(i.owing), source: '' }
    }),
    ...pays.map((p) => {
      const m = mOf(p.invoices?.matter_id)
      return { entry: p.id, type: 'Payment', number: p.reference || p.method, externalNumber: p.invoices?.number ?? '', description: `Payment of ${p.invoices?.number ?? ''}`,
        customerNumber: m?.clients?.number ?? '', customerName: m?.clients?.name ?? '', matterNumber: m?.number ?? '', matterName: m?.title ?? '',
        date: p.paid_on, posted: p.paid_on, dueDate: '', amount: -num(p.amount), exGst: null, outstanding: 0, source: p.method }
    }),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const byMonth = months.map((mo) => {
    const inv = invs.filter((i) => String(i.invoice_date).startsWith(mo))
    return { month: mo, invoiced: round2(inv.reduce((s, i) => s + num(i.total), 0)), credited: 0,
      received: round2(pays.filter((p) => String(p.paid_on).startsWith(mo)).reduce((s, p) => s + num(p.amount), 0)), other: 0, invoices: inv.length }
  })
  return {
    from, to,
    invoiced: round2(byMonth.reduce((s, x) => s + x.invoiced, 0)), credited: 0, received: round2(byMonth.reduce((s, x) => s + x.received, 0)), other: 0,
    invoices: invs.length, months: byMonth, docs, fetchedAt: now(),
  }
}

// ---------------------------------------------------------------- finance/debtors (fin_debtors)
async function financeDebtors(c: Ctx) {
  const w = await whoami()
  if (!w.perms.finance) fail(403, "You don't have permission to see finance figures: executive finance reporting is switched off for you.")
  const asAt = c.q('asAt') || today()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asAt)) fail(400, 'Bad date.')
  const basis = c.q('basis') === 'invoice' ? 'invoice' : 'due'
  const rows = must(await supabase.rpc('fin_debtors', { p_as_at: asAt })) as any[]
  const labels = basis === 'due' ? ['Not yet due', '1-30 days overdue', '31-60 days', '61-90 days', 'Over 90 days'] : ['0-30 days', '31-60 days', '61-90 days', 'Over 90 days']
  const docs = rows.map((r) => {
    const from = basis === 'invoice' ? r.invoice_date : (r.due_date ?? r.invoice_date)
    const days = daysBetween(from, asAt)
    const bucket = basis === 'due' ? (days <= 0 ? 0 : 1 + bucketOf(days)) : bucketOf(days)
    return { entry: r.number, type: 'Invoice', number: r.number, externalNumber: '', description: '', customerNumber: '', customerName: r.client_name,
      matterNumber: r.matter_number, matterName: '', date: r.invoice_date, posted: r.invoice_date, dueDate: r.due_date ?? '',
      amount: num(r.total), exGst: null, outstanding: num(r.owing), source: '', days, bucket }
  }).filter((d) => Math.abs(d.outstanding) >= 0.005)
  const buckets = labels.map((_, i) => round2(docs.filter((d) => d.bucket === i).reduce((s, d) => s + d.outstanding, 0)))
  const clients = new Map<string, any>()
  for (const d of docs) {
    const v = clients.get(d.customerName) ?? { number: '', name: d.customerName, outstanding: 0, buckets: labels.map(() => 0), documents: 0, oldestDays: 0 }
    v.outstanding = round2(v.outstanding + d.outstanding); v.buckets[d.bucket] = round2(v.buckets[d.bucket] + d.outstanding); v.documents++
    v.oldestDays = Math.max(v.oldestDays, d.days)
    clients.set(d.customerName, v)
  }
  const outstanding = round2(docs.reduce((s, d) => s + d.outstanding, 0))
  return {
    asAt, basis, bucketLabels: labels, outstanding, buckets, overdue: basis === 'due' ? round2(outstanding - buckets[0]) : null,
    unappliedCredits: 0, documents: docs.length, ledgerFrom: null, ledgerTo: null,
    clients: [...clients.values()].sort((a, b) => b.outstanding - a.outstanding),
    docs: docs.sort((a, b) => b.days - a.days || b.outstanding - a.outstanding), fetchedAt: now(), today: today(),
  }
}

async function lastInvoices(c: Ctx) {
  if (c.q('cached') === '1') return { cached: false }
  const w = await whoami()
  if (!canBill(w.perms, 'read')) fail(403, "You don't have permission to see invoices.")
  const invs = await all<any>(() => supabase.from('invoices').select('matter_id, invoice_date').eq('status', 'posted'))
  const matters = await allMatters()
  const out: Record<string, any> = {}
  for (const i of invs) {
    const n = matters.find((m) => m.id === i.matter_id)?.number
    if (n && (!out[n] || out[n].lastInvoice < i.invoice_date)) out[n] = { lastInvoice: i.invoice_date, daysSinceInvoice: daysBetween(i.invoice_date, today()) }
  }
  return { matters: out, fetchedAt: now(), finance: true }
}

export function financeRoutes(r: Router): void {
  r.on('GET', 'finance/matter', financeMatter)
    .on('GET', 'finance/wip', financeWip)
    .on('GET', 'finance/billing', financeBilling)
    .on('GET', 'finance/debtors', financeDebtors)
    .on('GET', 'finance/lastinvoices', lastInvoices)
  statsRoutes(r)
  disbRoutes(r)
}
