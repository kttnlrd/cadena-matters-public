import { supabase } from './client'
import type { Matter } from './db'

function fail(error: { message: string } | null): asserts error is null {
  if (error) throw new Error(error.message)
}
const n = (v: unknown) => Number(v ?? 0)

export type MatterWithType = Matter & { work_type?: string | null }

export interface MatterSummary {
  wipNet: number // posted, billable, unbilled (time + disbursements), net of adjustments
  draftTime: number // time entries not yet posted
  draftInvoices: number
  draftInvoiceTotal: number
  owing: number // posted invoices unpaid
  trustBalance: number
  billedFees: number // posted invoices, fees ex GST
  billedTotal: number // posted invoices, total inc GST
}

export async function getMatterSummary(matterId: string): Promise<MatterSummary> {
  const [wip, inv, bal, trust] = await Promise.all([
    supabase.from('wip_items').select('kind, net, status, invoice_id, billable').eq('matter_id', matterId),
    supabase.from('invoices').select('status, fees_ex_gst, total').eq('matter_id', matterId),
    supabase.from('invoice_balances').select('owing, status').eq('matter_id', matterId),
    supabase.from('trust_matter_balances').select('balance').eq('matter_id', matterId),
  ])
  fail(wip.error)
  fail(inv.error)
  fail(bal.error)
  fail(trust.error)
  let wipNet = 0
  let draftTime = 0
  for (const r of wip.data ?? []) {
    if (r.status === 'posted' && r.billable && !r.invoice_id) wipNet += n(r.net)
    if (r.kind === 'time' && r.status === 'draft') draftTime += n(r.net)
  }
  const drafts = (inv.data ?? []).filter((i) => i.status === 'draft')
  const posted = (inv.data ?? []).filter((i) => i.status === 'posted')
  return {
    wipNet,
    draftTime,
    draftInvoices: drafts.length,
    draftInvoiceTotal: drafts.reduce((s, i) => s + n(i.total), 0),
    owing: (bal.data ?? []).filter((b) => b.status === 'posted').reduce((s, b) => s + n(b.owing), 0),
    trustBalance: (trust.data ?? []).reduce((s, t) => s + n(t.balance), 0),
    billedFees: posted.reduce((s, i) => s + n(i.fees_ex_gst), 0),
    billedTotal: posted.reduce((s, i) => s + n(i.total), 0),
  }
}

export interface TimeBreakdownRow {
  key: string
  minutesAll: number
  valueAll: number
  minutesUnbilled: number
  valueUnbilled: number
}

/** Time by person and by work type, all-time and unbilled (posted, billable, not on an invoice). */
export async function getTimeBreakdown(matterId: string): Promise<{
  byStaff: TimeBreakdownRow[]
  byWorkType: TimeBreakdownRow[]
}> {
  const { data, error } = await supabase
    .from('wip_items')
    .select('staff_id, minutes, net, status, invoice_id, work_type, billable')
    .eq('matter_id', matterId)
    .eq('kind', 'time')
  fail(error)
  const s = new Map<string, TimeBreakdownRow>()
  const w = new Map<string, TimeBreakdownRow>()
  const add = (m: Map<string, TimeBreakdownRow>, key: string, mins: number, val: number, unbilled: boolean) => {
    const r = m.get(key) ?? { key, minutesAll: 0, valueAll: 0, minutesUnbilled: 0, valueUnbilled: 0 }
    r.minutesAll += mins
    r.valueAll += val
    if (unbilled) {
      r.minutesUnbilled += mins
      r.valueUnbilled += val
    }
    m.set(key, r)
  }
  for (const r of data ?? []) {
    const unbilled = r.status === 'posted' && r.billable && !r.invoice_id
    add(s, r.staff_id ?? '', n(r.minutes), n(r.net), unbilled)
    add(w, r.work_type ?? '', n(r.minutes), n(r.net), unbilled)
  }
  const sort = (m: Map<string, TimeBreakdownRow>) => [...m.values()].sort((a, b) => b.valueAll - a.valueAll)
  return { byStaff: sort(s), byWorkType: sort(w) }
}

export interface WorkTypeOpt {
  code: string
  name: string
  chargeable: boolean
  active: boolean
}
export async function listWorkTypeOptions(): Promise<WorkTypeOpt[]> {
  const { data, error } = await supabase.from('work_types').select('*').order('name')
  fail(error)
  return data as WorkTypeOpt[]
}

export async function setMatterWorkType(matterId: string, code: string | null): Promise<void> {
  const { error } = await supabase.from('matters').update({ work_type: code }).eq('id', matterId)
  fail(error)
}

// ---------------------------------------------------------------- disbursements
export interface Disbursement {
  id: string
  matter_id: string
  incurred_on: string
  kind: 'soft' | 'hard'
  supplier: string
  supplier_ref: string
  description: string
  amount_ex_gst: number
  gst: number
  billable: boolean
  status: 'draft' | 'posted' | 'billed' | 'written_off'
  invoice_id: string | null
  invoice_number: string | null
}

export async function listDisbursements(matterId: string): Promise<Disbursement[]> {
  const { data, error } = await supabase
    .from('disbursements')
    .select('*, invoices(number)')
    .eq('matter_id', matterId)
    .order('incurred_on', { ascending: false })
    .order('created_at', { ascending: false })
  fail(error)
  return (data ?? []).map((r: any) => ({
    ...r,
    amount_ex_gst: n(r.amount_ex_gst),
    gst: n(r.gst),
    invoice_number: r.invoices?.number ?? null,
  }))
}

export interface DisbursementInput {
  incurred_on: string
  kind: 'soft' | 'hard'
  supplier: string
  supplier_ref: string
  description: string
  amount_ex_gst: number
  gst: number
  billable: boolean
}

export async function addDisbursement(matterId: string, staffId: string, d: DisbursementInput): Promise<void> {
  const { error } = await supabase.from('disbursements').insert({ ...d, matter_id: matterId, created_by: staffId })
  fail(error)
}

export async function updateDisbursement(id: string, d: DisbursementInput): Promise<void> {
  // select() so a policy that filters the row out shows up as an error, not a silent no-op
  const { data, error } = await supabase.from('disbursements').update(d).eq('id', id).select('id')
  fail(error)
  if (!data?.length) throw new Error('Not allowed to edit this disbursement')
}

export async function deleteDisbursement(id: string): Promise<void> {
  const { data, error } = await supabase.from('disbursements').delete().eq('id', id).select('id')
  fail(error)
  if (!data?.length) throw new Error('Not allowed to delete this disbursement (needs billing prepare)')
}

// ---------------------------------------------------------------- trust ledger markers
/** Ledger rows that reverse another transaction, and rows that were reversed (by txn_no). */
export async function getReversalMarks(matterId: string): Promise<{ reversal: Set<number>; reversed: Set<number> }> {
  const { data, error } = await supabase
    .from('trust_transactions')
    .select('id, txn_no, kind, reverses_id, trust_entries!inner(matter_id)')
    .eq('trust_entries.matter_id', matterId)
  fail(error)
  const rows = (data ?? []) as any[]
  const byId = new Map(rows.map((r) => [r.id as string, r.txn_no as number]))
  const reversal = new Set<number>()
  const reversed = new Set<number>()
  for (const r of rows) {
    if (r.reverses_id) {
      reversal.add(r.txn_no)
      const t = byId.get(r.reverses_id)
      if (t !== undefined) reversed.add(t)
    }
  }
  return { reversal, reversed }
}

// ---------------------------------------------------------------- matter view (CadenaX parity)
export interface MatterTiles {
  wipNet: number // posted, billable, unbilled WIP (time + disbursements), net of adjustments
  draftInvoices: number
  unpostedAmount: number // billable draft time
  unpostedMinutes: number
  invoiced: number // posted invoices, inc GST
  lastInvoiceDate: string | null
  paid: number
  outstanding: number
  oldestOverdueDays: number
  trustHeld: number
  billedFees: number // posted invoices, fees ex GST (for the estimate)
}

export async function getMatterTiles(matterId: string, today: string): Promise<MatterTiles> {
  const [wip, inv, bal, trust] = await Promise.all([
    supabase.from('wip_items').select('kind, net, minutes, status, invoice_id, billable').eq('matter_id', matterId),
    supabase.from('invoices').select('status, fees_ex_gst').eq('matter_id', matterId),
    supabase.from('invoice_balances').select('status, invoice_date, due_date, total, paid, owing').eq('matter_id', matterId),
    supabase.from('trust_matter_balances').select('balance').eq('matter_id', matterId),
  ])
  fail(wip.error)
  fail(inv.error)
  fail(bal.error)
  fail(trust.error)
  const t: MatterTiles = {
    wipNet: 0, draftInvoices: 0, unpostedAmount: 0, unpostedMinutes: 0, invoiced: 0, lastInvoiceDate: null,
    paid: 0, outstanding: 0, oldestOverdueDays: 0, trustHeld: 0, billedFees: 0,
  }
  for (const r of wip.data ?? []) {
    if (r.status === 'posted' && r.billable && !r.invoice_id) t.wipNet += n(r.net)
    if (r.kind === 'time' && r.status === 'draft') {
      t.unpostedMinutes += n(r.minutes)
      if (r.billable) t.unpostedAmount += n(r.net)
    }
  }
  for (const i of inv.data ?? []) {
    if (i.status === 'draft') t.draftInvoices++
    if (i.status === 'posted') t.billedFees += n(i.fees_ex_gst)
  }
  for (const b of bal.data ?? []) {
    if (b.status !== 'posted') continue
    t.invoiced += n(b.total)
    t.paid += n(b.paid)
    t.outstanding += n(b.owing)
    if (b.invoice_date && (!t.lastInvoiceDate || b.invoice_date > t.lastInvoiceDate)) t.lastInvoiceDate = b.invoice_date
    if (n(b.owing) > 0.004 && b.due_date && b.due_date < today) {
      t.oldestOverdueDays = Math.max(t.oldestOverdueDays, daysBetween(b.due_date, today))
    }
  }
  t.trustHeld = (trust.data ?? []).reduce((s, x) => s + n(x.balance), 0)
  return t
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000)
}

/** Estimate used: unbilled WIP plus fees billed (ex GST), against the estimate; alert at 75/90/100%. */
export function estimateUse(estimate: number | null, wipNet: number, billedFees: number) {
  if (!estimate) return null
  const used = wipNet + billedFees
  const pct = (used / estimate) * 100
  const level: 'amber' | 'orange' | 'red' | null = pct >= 100 ? 'red' : pct >= 90 ? 'orange' : pct >= 75 ? 'amber' : null
  return { used, pct, left: estimate - used, level }
}

export interface MatterTimeEntry {
  id: string
  matter_id: string
  staff_id: string
  work_date: string
  minutes: number
  narration: string
  rate: number
  amount: number
  billable: boolean
  status: 'draft' | 'posted' | 'billed' | 'written_off'
  invoice_id: string | null
  work_type: string | null
  staff: { initials: string; display_name: string } | null
}

export async function listMatterTimeEntries(matterId: string): Promise<MatterTimeEntry[]> {
  const { data, error } = await supabase
    .from('time_entries')
    .select('*, staff:staff_id(initials, display_name)')
    .eq('matter_id', matterId)
    .order('work_date', { ascending: false })
    .order('created_at', { ascending: false })
  fail(error)
  return (data ?? []).map((r: any) => ({ ...r, rate: n(r.rate), amount: n(r.amount) }))
}

/** Unbilled: draft or posted time (what can still change or be billed). */
export const isUnbilled = (e: MatterTimeEntry) => e.status === 'draft' || e.status === 'posted'

export interface TimeActor {
  staffId: string
  othersTime: boolean
  billPrepare: boolean
}

/** Why an entry can't be ticked for any action, or null when it can. Mirrors move_time_entries(). */
export function whyLocked(e: MatterTimeEntry, a: TimeActor): string | null {
  if (e.status === 'billed') return 'Billed: on a posted invoice.'
  if (e.status === 'written_off') return 'Written off.'
  if (e.invoice_id) return 'On a draft invoice: take it off the draft first.'
  if (e.status === 'draft' && e.staff_id !== a.staffId && !a.othersTime) return "Someone else's draft: you can't change other people's time."
  if (e.status === 'posted' && !a.billPrepare) return 'Posted time can be changed only by people who can prepare bills.'
  return null
}

/** The ticked entries each action applies to. */
export function actionSets(ticked: MatterTimeEntry[], a: TimeActor) {
  const ok = ticked.filter((e) => !whyLocked(e, a))
  return {
    move: ok,
    revert: ok.filter((e) => e.status === 'posted'),
    post: ok.filter((e) => e.status === 'draft'),
    remove: ok.filter((e) => e.status === 'draft'),
  }
}

/**
 * Shift-click: set every selectable row between the anchor and the clicked row (in the shown
 * order) to the clicked row's new state. Without an anchor in view, only the clicked row changes.
 */
export function rangeTick(
  order: string[], selectable: Set<string>, ticked: Set<string>, anchor: string | null, clicked: string, on: boolean,
): Set<string> {
  const next = new Set(ticked)
  const a = anchor ? order.indexOf(anchor) : -1
  const b = order.indexOf(clicked)
  const [lo, hi] = a < 0 ? [b, b] : [Math.min(a, b), Math.max(a, b)]
  for (let i = lo; i <= hi; i++) {
    const id = order[i]
    if (!selectable.has(id)) continue
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

/** Hours and the billable amount (time that isn't billable counts as nil, as in CadenaX). */
export function timeTotals(list: MatterTimeEntry[]) {
  return {
    count: list.length,
    minutes: list.reduce((s, e) => s + e.minutes, 0),
    amount: list.reduce((s, e) => s + (e.billable ? e.amount : 0), 0),
  }
}

export async function moveTimeEntries(ids: string[], matterId: string): Promise<number> {
  const { data, error } = await supabase.rpc('move_time_entries', { p_ids: ids, p_matter_id: matterId })
  fail(error)
  return Number(data)
}

export async function revertTimeToDraft(ids: string[]): Promise<number> {
  const { data, error } = await supabase.rpc('revert_time_to_draft', { p_ids: ids })
  fail(error)
  return Number(data)
}

export async function postDraftTime(ids: string[]): Promise<void> {
  const { data, error } = await supabase.from('time_entries').update({ status: 'posted' }).in('id', ids).select('id')
  fail(error)
  if ((data?.length ?? 0) !== ids.length) throw new Error('Some entries could not be posted (not yours, or no longer drafts)')
}

export async function deleteDraftTime(ids: string[]): Promise<void> {
  const { data, error } = await supabase.from('time_entries').delete().in('id', ids).select('id')
  fail(error)
  if ((data?.length ?? 0) !== ids.length) throw new Error('Some entries could not be deleted (not yours, or no longer drafts)')
}

export interface MatterInvoice {
  id: string
  number: string | null
  status: 'draft' | 'posted' | 'void'
  invoice_date: string | null
  due_date: string | null
  fees_ex_gst: number
  disb_ex_gst: number
  total: number
  paid: number
  owing: number
  void_reason: string | null
  created_at: string
}

export async function listMatterInvoiceBalances(matterId: string): Promise<MatterInvoice[]> {
  const [inv, bal] = await Promise.all([
    supabase.from('invoices')
      .select('id, number, status, invoice_date, due_date, fees_ex_gst, disb_ex_gst, total, void_reason, created_at')
      .eq('matter_id', matterId).order('created_at', { ascending: false }),
    supabase.from('invoice_balances').select('invoice_id, paid, owing').eq('matter_id', matterId),
  ])
  fail(inv.error)
  fail(bal.error)
  const b = new Map((bal.data ?? []).map((x: any) => [x.invoice_id as string, x]))
  return (inv.data ?? []).map((i: any) => ({
    ...i, fees_ex_gst: n(i.fees_ex_gst), disb_ex_gst: n(i.disb_ex_gst), total: n(i.total),
    paid: n(b.get(i.id)?.paid), owing: i.status === 'posted' ? n(b.get(i.id)?.owing) : 0,
  }))
}

export interface MatterPayment {
  id: string
  invoice_id: string
  invoice_number: string | null
  paid_on: string
  amount: number
  method: string
  reference: string
}

export async function listMatterPayments(matterId: string): Promise<MatterPayment[]> {
  const { data, error } = await supabase
    .from('payments')
    .select('id, invoice_id, paid_on, amount, method, reference, invoices!inner(number, matter_id)')
    .eq('invoices.matter_id', matterId)
    .order('paid_on', { ascending: false })
  fail(error)
  return (data ?? []).map((p: any) => ({ ...p, amount: n(p.amount), invoice_number: p.invoices?.number ?? null }))
}
