import { supabase } from './client'

export interface WipItem {
  kind: 'time' | 'disbursement'
  id: string
  matter_id: string
  staff_id: string | null
  item_date: string
  minutes: number | null
  description: string
  rate: number | null
  recorded: number
  adjustment: number
  net: number
  status: string
  invoice_id: string | null
  work_type: string | null
  billable: boolean
}

export interface InvoiceRow {
  id: string
  number: string | null
  matter_id: string
  client_id: string
  status: 'draft' | 'posted' | 'void'
  invoice_date: string | null
  due_date: string | null
  period_from: string | null
  period_to: string | null
  notes: string
  fees_ex_gst: number
  disb_ex_gst: number
  gst: number
  total: number
  void_reason: string | null
  created_at: string
  matters: { number: string; title: string } | null
  clients: { number: string; name: string; abn: string | null; address: string | null } | null
}

export interface InvoiceBalance {
  invoice_id: string
  number: string | null
  matter_id: string
  client_id: string
  status: string
  invoice_date: string | null
  due_date: string | null
  total: number
  paid: number
  owing: number
}

export interface InvoiceLine {
  id: string
  invoice_id: string
  sort: number
  kind: 'time' | 'disbursement' | 'fixed_fee' | 'comment'
  description: string
  minutes: number | null
  amount_ex_gst: number
  gst_rate: number
  gst: number
}

export interface PaymentRow {
  id: string
  invoice_id: string
  paid_on: string
  amount: number
  method: string
  reference: string
}

export interface Adjustment {
  id: string
  batch_id: string
  time_entry_id: string | null
  disbursement_id: string | null
  amount: number
  reason: string
  created_by: string
  created_at: string
}

export interface AdjustPreviewRow {
  item_kind: 'time' | 'disbursement'
  item_id: string
  net_before: number
  net_after: number
}

export interface AdjustBatch {
  batch_id: string
  reason: string
  created_by: string
  created_at: string
  total: number
  count: number
}

export type PayMethod = 'eft' | 'card' | 'bpay' | 'cheque' | 'other'

type WipLite = Pick<WipItem, 'matter_id' | 'kind' | 'net' | 'item_date'>

function fail(error: { message: string } | null): asserts error is null {
  if (error) throw new Error(error.message)
}
const n = (v: unknown) => Number(v ?? 0)

// ---------------------------------------------------------------- pure helpers
export const round2 = (x: number) => Math.round(x * 100) / 100
export const wipKey = (i: { kind: string; id: string }) => `${i.kind}:${i.id}`

/** Sum of net for the ticked items. */
export function sumNet(items: WipItem[], ticked: Set<string>): number {
  return round2(items.filter((i) => ticked.has(wipKey(i))).reduce((s, i) => s + i.net, 0))
}

/** Whole days past due as at `today` (YYYY-MM-DD); 0 when not overdue or nothing owing. */
export function daysOverdue(due: string | null, owing: number, status: string, today: string): number {
  if (!due || status !== 'posted' || owing <= 0) return 0
  const d = Date.parse(due.slice(0, 10) + 'T00:00:00Z')
  const t = Date.parse(today + 'T00:00:00Z')
  return Math.max(0, Math.round((t - d) / 86400000))
}

/** Group per-item adjustments into batches, newest first. */
export function groupBatches(rows: Adjustment[]): AdjustBatch[] {
  const map = new Map<string, AdjustBatch>()
  for (const r of rows) {
    const b = map.get(r.batch_id)
    if (b) {
      b.total = round2(b.total + n(r.amount))
      b.count += 1
      if (r.created_at < b.created_at) b.created_at = r.created_at
    } else {
      map.set(r.batch_id, {
        batch_id: r.batch_id, reason: r.reason, created_by: r.created_by,
        created_at: r.created_at, total: round2(n(r.amount)), count: 1,
      })
    }
  }
  return [...map.values()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** Swap a line with its neighbour; returns renumbered sorts for the whole list, or null at an edge. */
export function swapSorts(lines: { id: string; sort: number }[], index: number, dir: -1 | 1) {
  const j = index + dir
  if (j < 0 || j >= lines.length) return null
  const order = lines.map((l) => l.id)
  order[index] = lines[j].id
  order[j] = lines[index].id
  return order.map((id, k) => ({ id, sort: k + 1 }))
}

export interface WorklistRow {
  matter_id: string
  time: number
  disb: number
  oldest: string | null
}

export function buildWorklist(items: WipLite[]): WorklistRow[] {
  const map = new Map<string, WorklistRow>()
  for (const i of items) {
    const r = map.get(i.matter_id) ?? { matter_id: i.matter_id, time: 0, disb: 0, oldest: null }
    if (i.kind === 'time') r.time = round2(r.time + n(i.net))
    else r.disb = round2(r.disb + n(i.net))
    if (!r.oldest || i.item_date < r.oldest) r.oldest = i.item_date
    map.set(i.matter_id, r)
  }
  return [...map.values()].sort((a, b) => b.time + b.disb - (a.time + a.disb))
}

// ---------------------------------------------------------------- WIP
const WIP_COLS =
  'kind,id,matter_id,staff_id,item_date,minutes,description,rate,recorded,adjustment,net,status,invoice_id,work_type,billable'

function normWip(r: WipItem): WipItem {
  return {
    ...r, recorded: n(r.recorded), adjustment: n(r.adjustment), net: n(r.net),
    rate: r.rate === null ? null : n(r.rate),
  }
}

export async function listMatterWip(matterId: string): Promise<WipItem[]> {
  const { data, error } = await supabase
    .from('wip_items').select(WIP_COLS)
    .eq('matter_id', matterId).eq('status', 'posted').is('invoice_id', null).eq('billable', true)
    .order('item_date').order('id')
  fail(error)
  return (data as WipItem[]).map(normWip)
}

/** Every matter's unbilled WIP, paged past the 1000-row API limit. */
export async function listAllUnbilledWip(): Promise<WipLite[]> {
  const out: WipLite[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('wip_items').select('matter_id,kind,net,item_date,id')
      .eq('status', 'posted').is('invoice_id', null).eq('billable', true)
      .order('id').range(from, from + 999)
    fail(error)
    const rows = data as WipLite[]
    out.push(...rows.map((r) => ({ ...r, net: n(r.net) })))
    if (rows.length < 1000) break
  }
  return out
}

export async function listAllTrustBalances(): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  const { data, error } = await supabase.from('trust_matter_balances').select('matter_id,balance')
  fail(error)
  for (const r of data as { matter_id: string; balance: number }[]) {
    map.set(r.matter_id, round2((map.get(r.matter_id) ?? 0) + n(r.balance)))
  }
  return map
}

export async function matterTrustBalance(matterId: string): Promise<number> {
  const { data, error } = await supabase.from('trust_matter_balances').select('balance').eq('matter_id', matterId)
  fail(error)
  return round2((data as { balance: number }[]).reduce((s, r) => s + n(r.balance), 0))
}

export async function accountTrustBalance(matterId: string, accountId: string): Promise<number> {
  const { data, error } = await supabase.from('trust_matter_balances').select('balance')
    .eq('matter_id', matterId).eq('account_id', accountId)
  fail(error)
  return round2((data as { balance: number }[]).reduce((s, r) => s + n(r.balance), 0))
}

// ---------------------------------------------------------------- adjustments
type ItemRef = { kind: string; id: string }

export async function previewAdjust(items: ItemRef[], target: number): Promise<AdjustPreviewRow[]> {
  const { data, error } = await supabase.rpc('adjust_wip', {
    p_kinds: items.map((i) => i.kind), p_ids: items.map((i) => i.id),
    p_target: target, p_reason: '', p_apply: false,
  })
  fail(error)
  return (data as AdjustPreviewRow[]).map((r) => ({ ...r, net_before: n(r.net_before), net_after: n(r.net_after) }))
}

export async function applyAdjust(items: ItemRef[], target: number, reason: string): Promise<void> {
  const { error } = await supabase.rpc('adjust_wip', {
    p_kinds: items.map((i) => i.kind), p_ids: items.map((i) => i.id),
    p_target: target, p_reason: reason, p_apply: true,
  })
  fail(error)
}

export async function undoAdjustment(batchId: string): Promise<void> {
  const { error } = await supabase.rpc('undo_adjustment_batch', { p_batch: batchId })
  fail(error)
}

/** Adjustments touching this matter's time entries or disbursements. */
export async function listMatterAdjustments(matterId: string): Promise<Adjustment[]> {
  const [t, d] = await Promise.all([
    supabase.from('time_entries').select('id').eq('matter_id', matterId),
    supabase.from('disbursements').select('id').eq('matter_id', matterId),
  ])
  fail(t.error)
  fail(d.error)
  const tids = (t.data as { id: string }[]).map((r) => r.id)
  const dids = (d.data as { id: string }[]).map((r) => r.id)
  const out: Adjustment[] = []
  for (let i = 0; i < tids.length; i += 100) {
    const { data, error } = await supabase.from('wip_adjustments').select('*').in('time_entry_id', tids.slice(i, i + 100))
    fail(error)
    out.push(...(data as Adjustment[]))
  }
  for (let i = 0; i < dids.length; i += 100) {
    const { data, error } = await supabase.from('wip_adjustments').select('*').in('disbursement_id', dids.slice(i, i + 100))
    fail(error)
    out.push(...(data as Adjustment[]))
  }
  return out
}

// ---------------------------------------------------------------- invoices
const INV_SELECT = '*, matters(number,title), clients(number,name,abn,address)'

function normInv(r: InvoiceRow): InvoiceRow {
  return { ...r, fees_ex_gst: n(r.fees_ex_gst), disb_ex_gst: n(r.disb_ex_gst), gst: n(r.gst), total: n(r.total) }
}

export async function listInvoices(which: 'draft' | 'posted_void'): Promise<InvoiceRow[]> {
  let q = supabase.from('invoices').select(INV_SELECT)
  q = which === 'draft' ? q.eq('status', 'draft') : q.in('status', ['posted', 'void'])
  const { data, error } = await q.order('created_at', { ascending: false }).limit(2000)
  fail(error)
  return (data as unknown as InvoiceRow[]).map(normInv)
}

export async function listMatterInvoices(matterId: string): Promise<InvoiceRow[]> {
  const { data, error } = await supabase.from('invoices').select(INV_SELECT)
    .eq('matter_id', matterId).order('created_at', { ascending: false })
  fail(error)
  return (data as unknown as InvoiceRow[]).map(normInv)
}

function normBal(b: InvoiceBalance): InvoiceBalance {
  return { ...b, total: n(b.total), paid: n(b.paid), owing: n(b.owing) }
}

export async function listBalances(): Promise<Map<string, InvoiceBalance>> {
  const { data, error } = await supabase.from('invoice_balances').select('*').limit(5000)
  fail(error)
  return new Map((data as InvoiceBalance[]).map((b) => [b.invoice_id, normBal(b)]))
}

export async function getInvoice(id: string): Promise<InvoiceRow> {
  const { data, error } = await supabase.from('invoices').select(INV_SELECT).eq('id', id).single()
  fail(error)
  return normInv(data as unknown as InvoiceRow)
}

export async function getBalance(id: string): Promise<InvoiceBalance> {
  const { data, error } = await supabase.from('invoice_balances').select('*').eq('invoice_id', id).single()
  fail(error)
  return normBal(data as InvoiceBalance)
}

export async function listLines(invoiceId: string): Promise<InvoiceLine[]> {
  const { data, error } = await supabase.from('invoice_lines').select('*').eq('invoice_id', invoiceId)
    .order('sort').order('id')
  fail(error)
  return (data as InvoiceLine[]).map((l) => ({
    ...l, amount_ex_gst: n(l.amount_ex_gst), gst_rate: n(l.gst_rate), gst: n(l.gst),
  }))
}

export async function listPayments(invoiceId: string): Promise<PaymentRow[]> {
  const { data, error } = await supabase.from('payments').select('*').eq('invoice_id', invoiceId).order('paid_on')
  fail(error)
  return (data as PaymentRow[]).map((p) => ({ ...p, amount: n(p.amount) }))
}

export async function createDraft(
  matterId: string,
  opts: { from?: string | null; to?: string | null; timeIds?: string[]; disbIds?: string[] },
): Promise<string> {
  const picked = opts.timeIds !== undefined || opts.disbIds !== undefined
  const { data, error } = await supabase.rpc('create_draft_invoice', {
    p_matter_id: matterId,
    p_from: opts.from || null,
    p_to: opts.to || null,
    p_time_ids: picked ? opts.timeIds ?? [] : null,
    p_disb_ids: picked ? opts.disbIds ?? [] : null,
    p_gst_rate: 0.1,
  })
  fail(error)
  return (data as { id: string }).id
}

export async function updateLine(
  id: string,
  patch: Partial<Pick<InvoiceLine, 'description' | 'amount_ex_gst' | 'gst_rate' | 'sort'>>,
) {
  const { error } = await supabase.from('invoice_lines').update(patch).eq('id', id)
  fail(error)
}

export async function setSorts(order: { id: string; sort: number }[]) {
  for (const o of order) await updateLine(o.id, { sort: o.sort })
}

export async function addCommentLine(invoiceId: string, description: string, sort: number) {
  const { error } = await supabase.from('invoice_lines').insert({
    invoice_id: invoiceId, kind: 'comment', description, amount_ex_gst: 0, gst_rate: 0, sort,
  })
  fail(error)
}

export async function deleteLine(id: string) {
  const { error } = await supabase.from('invoice_lines').delete().eq('id', id)
  fail(error)
}

export async function saveNotes(invoiceId: string, notes: string) {
  const { error } = await supabase.from('invoices').update({ notes }).eq('id', invoiceId)
  fail(error)
}

export async function postInvoice(id: string, date: string, dueDays: number) {
  const { error } = await supabase.rpc('post_invoice', { p_id: id, p_invoice_date: date, p_due_days: dueDays })
  fail(error)
}

export async function deleteDraft(id: string) {
  const { error } = await supabase.rpc('delete_draft_invoice', { p_id: id })
  fail(error)
}

export async function voidInvoice(id: string, reason: string) {
  const { error } = await supabase.rpc('void_invoice', { p_id: id, p_reason: reason })
  fail(error)
}

export async function recordPayment(id: string, paidOn: string, amount: number, method: PayMethod, reference: string) {
  const { error } = await supabase.rpc('record_payment', {
    p_invoice_id: id, p_paid_on: paidOn, p_amount: amount, p_method: method, p_reference: reference,
  })
  fail(error)
}

export async function payFromTrust(id: string, accountId: string, paidOn: string, amount: number) {
  const { error } = await supabase.rpc('pay_invoice_from_trust', {
    p_invoice_id: id, p_account_id: accountId, p_paid_on: paidOn, p_amount: amount,
  })
  fail(error)
}

// ---------------------------------------------------------------- CadenaX worklist
/** One row of the billing_worklist view: a matter with draft time, unbilled WIP or a draft invoice. */
export interface BillingWorklistRow {
  matter_id: string
  number: string
  title: string
  status: string
  client_id: string
  responsible_id: string | null
  billing_basis: string
  estimate_amount: number | null
  draft_minutes: number
  draft_value: number
  posted_minutes: number
  posted_time: number
  posted_disb: number
  oldest_wip: string | null
  draft_invoices: number
  draft_invoice_ex_gst: number
  invoiced_ex_gst: number
  trust_held: number
  open_notes: number
  notes: string | null
  estimate_used_pct: number | null
}

export type WorklistFilter = 'all' | 'mine' | 'drafts'

/** CadenaX's estimate alert: the highest of 75, 90 and 100 that the percentage used has reached. */
export function estimateAlert(pct: number | null | undefined): 75 | 90 | 100 | null {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return null
  if (pct >= 100) return 100
  if (pct >= 90) return 90
  if (pct >= 75) return 75
  return null
}

/** All / My matters (responsible person) / Has draft, as the CadenaX worklist. */
export function filterWorklist<T extends Pick<BillingWorklistRow, 'responsible_id' | 'draft_invoices'>>(
  rows: T[], filter: WorklistFilter, myStaffId: string | null,
): T[] {
  if (filter === 'mine') return rows.filter((r) => myStaffId !== null && r.responsible_id === myStaffId)
  if (filter === 'drafts') return rows.filter((r) => r.draft_invoices > 0)
  return rows
}

/** Minutes as decimal hours, as CadenaX shows them (1.5, 0.25); blank for none. */
export function hoursText(mins: number): string {
  if (!mins) return ''
  return (mins / 60).toLocaleString('en-AU', { maximumFractionDigits: 2 })
}

export const worklistTotal =(r: Pick<BillingWorklistRow, 'draft_value' | 'posted_time' | 'posted_disb'>) =>
  round2(r.draft_value + r.posted_time + r.posted_disb)

export async function listBillingWorklist(): Promise<BillingWorklistRow[]> {
  const { data, error } = await supabase.from('billing_worklist').select('*').limit(5000)
  fail(error)
  return (data as BillingWorklistRow[]).map((r) => ({
    ...r,
    estimate_amount: r.estimate_amount === null ? null : n(r.estimate_amount),
    draft_minutes: n(r.draft_minutes), draft_value: n(r.draft_value), posted_minutes: n(r.posted_minutes),
    posted_time: n(r.posted_time), posted_disb: n(r.posted_disb), draft_invoices: n(r.draft_invoices),
    draft_invoice_ex_gst: n(r.draft_invoice_ex_gst), invoiced_ex_gst: n(r.invoiced_ex_gst),
    trust_held: n(r.trust_held), open_notes: n(r.open_notes),
    estimate_used_pct: r.estimate_used_pct === null ? null : n(r.estimate_used_pct),
  }))
}

// ---------------------------------------------------------------- billing notes (matter tasks)
export interface MatterTask {
  id: string
  matter_id: string
  kind: 'billing_note' | 'todo'
  description: string
  status: 'open' | 'done'
  created_by: string
  created_at: string
  done_at: string | null
}

export async function listMatterTasks(matterId: string, kind: MatterTask['kind'] = 'billing_note'): Promise<MatterTask[]> {
  const { data, error } = await supabase.from('matter_tasks').select('*')
    .eq('matter_id', matterId).eq('kind', kind).order('created_at')
  fail(error)
  return data as MatterTask[]
}

export async function addMatterTask(matterId: string, description: string, kind: MatterTask['kind'] = 'billing_note') {
  const { error } = await supabase.from('matter_tasks').insert({ matter_id: matterId, kind, description })
  fail(error)
}

export async function setTaskDone(id: string, done: boolean) {
  const { error } = await supabase.from('matter_tasks').update({ status: done ? 'done' : 'open' }).eq('id', id)
  fail(error)
}

export async function deleteMatterTask(id: string) {
  const { error } = await supabase.from('matter_tasks').delete().eq('id', id)
  fail(error)
}

// ---------------------------------------------------------------- why didn't this bill?
export type WhyReason = 'draft' | 'non_billable' | 'written_off' | 'on_invoice' | 'outside_range'

export interface WhyRow {
  kind: 'time' | 'disbursement'
  id: string
  item_date: string
  staff_id: string | null
  description: string
  minutes: number | null
  amount: number
  reason: WhyReason
  invoice_id: string | null
  invoice_number: string | null
  invoice_status: 'draft' | 'posted' | 'void' | null
}

/** Plain-English reason an item is not in unbilled WIP. */
export function whyText(r: Pick<WhyRow, 'reason' | 'kind' | 'invoice_number' | 'invoice_status'>): string {
  switch (r.reason) {
    case 'draft': return 'Draft time, not posted yet'
    case 'non_billable': return 'Marked non-billable'
    case 'written_off': return 'Written off'
    case 'on_invoice':
      if (r.invoice_status === 'draft') return 'On a draft invoice (not posted yet)'
      if (r.invoice_number) return `Billed on ${r.invoice_number}${r.invoice_status === 'posted' ? '' : ` (${r.invoice_status ?? 'status not visible'})`}`
      return 'On an invoice you cannot see'
    case 'outside_range': return 'Unbilled, but outside the chosen date range'
  }
}

export async function whyNotBilled(matterId: string, from?: string | null, to?: string | null): Promise<WhyRow[]> {
  const { data, error } = await supabase.rpc('why_not_billed', { p_matter_id: matterId, p_from: from || null, p_to: to || null })
  fail(error)
  return (data as WhyRow[]).map((r) => ({ ...r, amount: n(r.amount) }))
}

// ---------------------------------------------------------------- firm details
export interface FirmSettings {
  legal_name: string
  trading_name: string
  abn: string
  address: string
  phone: string
  email: string
  website: string
  bank_account_name: string
  bank_bsb: string
  bank_account_number: string
  payment_terms: string
  invoice_footer: string
  default_due_days: number
}

export const EMPTY_FIRM: FirmSettings = {
  legal_name: '', trading_name: '', abn: '', address: '', phone: '', email: '', website: '',
  bank_account_name: '', bank_bsb: '', bank_account_number: '', payment_terms: '', invoice_footer: '',
  default_due_days: 14,
}

export async function getFirmSettings(): Promise<FirmSettings> {
  const { data, error } = await supabase.from('firm_settings').select('*').eq('id', true).maybeSingle()
  fail(error)
  return data ? { ...EMPTY_FIRM, ...(data as FirmSettings), default_due_days: n((data as FirmSettings).default_due_days) } : EMPTY_FIRM
}

export async function saveFirmSettings(patch: Partial<FirmSettings>) {
  const { data, error } = await supabase.from('firm_settings').update(patch).eq('id', true).select('id')
  fail(error)
  if (!data?.length) throw new Error('You do not have permission to change the firm details')
}

/** The firm's name for the invoice heading: trading name, else legal name, else a placeholder. */
export function firmDisplayName(f: FirmSettings): string {
  return f.trading_name.trim() || f.legal_name.trim() || 'Firm name not set (Setup > Firm)'
}
