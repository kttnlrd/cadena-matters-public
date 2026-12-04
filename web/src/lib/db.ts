import { supabase } from './client'
import type { TrustLine } from './logic'

export type Role = 'admin' | 'fee_earner' | 'support' | 'accounts'
export type MatterStatus = 'open' | 'on_hold' | 'closed'
export type BillingBasis = 'hourly' | 'fixed' | 'capped'
export type EntryStatus = 'draft' | 'posted' | 'billed' | 'written_off'

export interface Staff {
  id: string
  user_id: string | null
  email: string
  display_name: string
  initials: string
  role: Role
  active: boolean
}

export interface Client {
  id: string
  number: string
  name: string
  kind: string
  abn: string | null
  email: string | null
  phone: string | null
  address: string | null
}

export interface Matter {
  id: string
  number: string
  client_id: string
  title: string
  status: MatterStatus
  responsible_id: string | null
  billing_basis: BillingBasis
  fee_amount: number | null
  estimate_amount: number | null
  sharepoint_site_id: string | null
  sharepoint_drive_id: string | null
  sharepoint_item_id: string | null
  sharepoint_url: string | null
  opened_on: string
  closed_on: string | null
  clients: { number: string; name: string } | null
  responsible: { display_name: string; initials: string } | null
}

export interface Wip {
  matter_id: string
  unbilled_time: number
  unbilled_minutes: number
  draft_time: number
  unbilled_disbursements: number
}

export interface TimeEntry {
  id: string
  matter_id: string
  staff_id: string
  work_date: string
  minutes: number
  narration: string
  rate: number
  amount: number
  billable: boolean
  status: EntryStatus
  matters?: { number: string; title: string } | null
  staff?: { initials: string } | null
}

export interface TimerRow {
  staff_id: string
  matter_id: string | null
  narration: string
  started_at: string | null
  elapsed_seconds: number
}

export interface TrustAccount {
  id: string
  name: string
  bank: string
  bsb: string
  account_number: string
  active: boolean
}

export interface TrustTxn {
  id: string
  txn_no: number
  account_id: string
  kind: string
  txn_date: string
  method: string
  counterparty: string
  reference: string
  description: string
  authority_ref: string | null
  receipt_no: string | null
  reverses_id: string | null
  trust_entries: { matter_id: string; amount: number }[]
}

export interface LedgerRow {
  matter_id: string
  account_id: string
  txn_no: number
  txn_date: string
  kind: string
  receipt_no: string | null
  counterparty: string
  reference: string
  description: string
  authority_ref: string | null
  amount: number
  balance: number
}

export interface Reconciliation {
  id: string
  account_id: string
  as_at: string
  bank_statement_balance: number
  unpresented_total: number
  uncleared_total: number
  cashbook_balance: number
  ledger_total: number
  negative_ledgers: number
  reconciled: boolean
  notes: string
}

function fail(error: { message: string } | null): asserts error is null {
  if (error) throw new Error(error.message)
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

// ---------------------------------------------------------------- staff
export async function getMyStaff(userId: string): Promise<Staff | null> {
  const { data, error } = await supabase.from('staff').select('*').eq('user_id', userId).maybeSingle()
  fail(error)
  return data as Staff | null
}

// No-login dev mode: the database resolves the caller (first admin when signed out).
export async function getCurrentStaff(): Promise<Staff | null> {
  const { data, error } = await supabase.rpc('current_staff')
  fail(error)
  const row = Array.isArray(data) ? data[0] : data
  return row && (row as Staff).id ? (row as Staff) : null
}

export async function listStaff(): Promise<Staff[]> {
  const { data, error } = await supabase.from('staff').select('*').eq('active', true).order('display_name')
  fail(error)
  return data as Staff[]
}

// ---------------------------------------------------------------- clients and matters
const MATTER_SELECT = '*, clients(number, name), responsible:staff!responsible_id(display_name, initials)'

function matterRow(r: any): Matter {
  return { ...r, fee_amount: num(r.fee_amount), estimate_amount: num(r.estimate_amount) } as Matter
}

export async function listMatters(): Promise<Matter[]> {
  const { data, error } = await supabase
    .from('matters')
    .select(MATTER_SELECT)
    .order('number', { ascending: false })
    .limit(2000)
  fail(error)
  return (data ?? []).map(matterRow)
}

export async function getMatter(number: string): Promise<Matter | null> {
  const { data, error } = await supabase.from('matters').select(MATTER_SELECT).eq('number', number).maybeSingle()
  fail(error)
  return data ? matterRow(data) : null
}

export async function listClients(): Promise<Client[]> {
  const { data, error } = await supabase.from('clients').select('*').order('name')
  fail(error)
  return data as Client[]
}

export async function createClient(c: {
  name: string
  kind: string
  abn?: string
  email?: string
  phone?: string
  address?: string
}): Promise<Client> {
  const row = {
    name: c.name,
    kind: c.kind,
    abn: c.abn || null,
    email: c.email || null,
    phone: c.phone || null,
    address: c.address || null,
  }
  const { data, error } = await supabase.from('clients').insert(row).select().single()
  fail(error)
  return data as Client
}

export type PracticeArea = { code: string; name: string }

export async function listPracticeAreas(): Promise<PracticeArea[]> {
  const { data, error } = await supabase.from('practice_areas').select('code, name').eq('active', true).order('name')
  fail(error)
  return (data ?? []) as PracticeArea[]
}

export async function createMatter(m: {
  area: string
  client_id: string
  title: string
  responsible_id: string | null
  billing_basis: BillingBasis
  fee_amount: number | null
  estimate_amount: number | null
}): Promise<{ number: string }> {
  const { data, error } = await supabase.from('matters').insert(m).select('number').single()
  fail(error)
  mattersChanged()
  return data as { number: string }
}

export async function updateMatter(
  id: string,
  patch: Partial<Omit<Matter, 'id' | 'clients' | 'responsible'>>,
): Promise<void> {
  const { error } = await supabase.from('matters').update(patch).eq('id', id)
  fail(error)
  mattersChanged()
}

/** Tells open matter lists (e.g. the timer's) to refresh. Same name as TimerWidget's MATTERS_CHANGED. */
function mattersChanged() {
  window.dispatchEvent(new Event('matters-changed'))
}

export async function getWip(matterId: string): Promise<Wip | null> {
  const { data, error } = await supabase.from('matter_wip').select('*').eq('matter_id', matterId).maybeSingle()
  fail(error)
  if (!data) return null
  const d = data as any
  return {
    matter_id: d.matter_id,
    unbilled_time: Number(d.unbilled_time),
    unbilled_minutes: Number(d.unbilled_minutes),
    draft_time: Number(d.draft_time),
    unbilled_disbursements: Number(d.unbilled_disbursements),
  }
}

// ---------------------------------------------------------------- time
function entryRow(r: any): TimeEntry {
  return { ...r, rate: Number(r.rate), amount: Number(r.amount) } as TimeEntry
}

export async function listMatterTime(matterId: string): Promise<TimeEntry[]> {
  const { data, error } = await supabase
    .from('time_entries')
    .select('*, staff:staff_id(initials)')
    .eq('matter_id', matterId)
    .order('work_date', { ascending: false })
    .order('created_at', { ascending: false })
  fail(error)
  return (data ?? []).map(entryRow)
}

export async function listMyTime(staffId: string, from: string, to: string): Promise<TimeEntry[]> {
  const { data, error } = await supabase
    .from('time_entries')
    .select('*, matters(number, title)')
    .eq('staff_id', staffId)
    .gte('work_date', from)
    .lte('work_date', to)
    .order('work_date')
    .order('created_at')
  fail(error)
  return (data ?? []).map(entryRow)
}

export async function addTimeEntry(e: {
  matter_id: string
  staff_id: string
  work_date: string
  minutes: number
  narration: string
  billable: boolean
}): Promise<void> {
  const { error } = await supabase.from('time_entries').insert(e)
  fail(error)
}

export async function updateTimeEntry(
  id: string,
  patch: { work_date: string; minutes: number; narration: string; billable: boolean },
): Promise<void> {
  const { error } = await supabase.from('time_entries').update(patch).eq('id', id)
  fail(error)
}

export async function deleteTimeEntry(id: string): Promise<void> {
  const { error } = await supabase.from('time_entries').delete().eq('id', id)
  fail(error)
}

export async function postTimeEntries(ids: string[]): Promise<void> {
  if (!ids.length) return
  const { error } = await supabase.from('time_entries').update({ status: 'posted' }).in('id', ids)
  fail(error)
}

// ---------------------------------------------------------------- timer
export async function getTimer(staffId: string): Promise<TimerRow | null> {
  const { data, error } = await supabase.from('timers').select('*').eq('staff_id', staffId).maybeSingle()
  fail(error)
  return data as TimerRow | null
}

export async function saveTimer(t: TimerRow): Promise<void> {
  const { error } = await supabase.from('timers').upsert({ ...t, updated_at: new Date().toISOString() })
  fail(error)
}

export async function clearTimer(staffId: string): Promise<void> {
  const { error } = await supabase.from('timers').delete().eq('staff_id', staffId)
  fail(error)
}

// ---------------------------------------------------------------- trust (reads)
export async function listTrustAccounts(): Promise<TrustAccount[]> {
  const { data, error } = await supabase.from('trust_accounts').select('*').eq('active', true).order('name')
  fail(error)
  return data as TrustAccount[]
}

export async function listTrustBalances(accountId: string): Promise<{ matter_id: string; balance: number }[]> {
  const { data, error } = await supabase
    .from('trust_matter_balances')
    .select('matter_id, balance')
    .eq('account_id', accountId)
  fail(error)
  return (data ?? []).map((r: any) => ({ matter_id: r.matter_id, balance: Number(r.balance) }))
}

export async function listTrustTransactions(accountId: string): Promise<TrustTxn[]> {
  const { data, error } = await supabase
    .from('trust_transactions')
    .select('*, trust_entries(matter_id, amount)')
    .eq('account_id', accountId)
    .order('txn_no', { ascending: false })
    .limit(300)
  fail(error)
  return (data ?? []).map((t: any) => ({
    ...t,
    trust_entries: t.trust_entries.map((e: any) => ({ ...e, amount: Number(e.amount) })),
  }))
}

export async function listMatterLedger(matterId: string): Promise<LedgerRow[]> {
  const { data, error } = await supabase
    .from('trust_matter_ledger')
    .select('*')
    .eq('matter_id', matterId)
    .order('txn_date')
    .order('txn_no')
  fail(error)
  return (data ?? []).map((r: any) => ({ ...r, amount: Number(r.amount), balance: Number(r.balance) }))
}

export async function listReconciliations(accountId: string): Promise<Reconciliation[]> {
  const { data, error } = await supabase
    .from('trust_reconciliations')
    .select('*')
    .eq('account_id', accountId)
    .order('as_at', { ascending: false })
    .order('prepared_at', { ascending: false })
  fail(error)
  return (data ?? []).map((r: any) => ({
    ...r,
    bank_statement_balance: Number(r.bank_statement_balance),
    unpresented_total: Number(r.unpresented_total),
    uncleared_total: Number(r.uncleared_total),
    cashbook_balance: Number(r.cashbook_balance),
    ledger_total: Number(r.ledger_total),
  }))
}

// ---------------------------------------------------------------- trust (RPC only)
export async function postTrustTransaction(p: {
  account_id: string
  kind: 'receipt' | 'withdrawal' | 'transfer_to_office' | 'inter_matter_transfer'
  txn_date: string
  method: string
  counterparty: string
  description: string
  lines: TrustLine[]
  reference: string
  authority_ref: string | null
}): Promise<void> {
  const { error } = await supabase.rpc('post_trust_transaction', {
    p_account_id: p.account_id,
    p_kind: p.kind,
    p_txn_date: p.txn_date,
    p_method: p.method,
    p_counterparty: p.counterparty,
    p_description: p.description,
    p_lines: p.lines,
    p_reference: p.reference,
    p_authority_ref: p.authority_ref,
  })
  fail(error)
}

export async function reverseTrustTransaction(id: string, txnDate: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc('reverse_trust_transaction', {
    p_id: id,
    p_txn_date: txnDate,
    p_reason: reason,
  })
  fail(error)
}

export async function recordTrustReconciliation(p: {
  account_id: string
  as_at: string
  bank_balance: number
  unpresented: number
  uncleared: number
  notes: string
}): Promise<void> {
  const { error } = await supabase.rpc('record_trust_reconciliation', {
    p_account_id: p.account_id,
    p_as_at: p.as_at,
    p_bank_balance: p.bank_balance,
    p_unpresented: p.unpresented,
    p_uncleared: p.uncleared,
    p_notes: p.notes,
  })
  fail(error)
}
