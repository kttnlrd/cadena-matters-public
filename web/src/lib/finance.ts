import { supabase } from './client'

/** Calls and types for the finance report functions (all read-only, finance permission). */

type Row = Record<string, unknown>

async function call<T>(fn: string, args: Row, numeric: string[]): Promise<T[]> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((r) => {
    const o = { ...r }
    for (const k of numeric) if (o[k] !== null && o[k] !== undefined) o[k] = Number(o[k])
    return o as T
  })
}

export interface ProductivityRow {
  period_from: string; period_to: string; chargeable_minutes: number; nonchargeable_minutes: number
  recorded_value: number; billed: number; collected: number; capacity_hours: number
}
export const getProductivity = (from: string, to: string, bucket: 'week' | 'month') =>
  call<ProductivityRow>('fin_productivity', { p_from: from, p_to: to, p_bucket: bucket },
    ['chargeable_minutes', 'nonchargeable_minutes', 'recorded_value', 'billed', 'collected', 'capacity_hours'])

export interface WorkTypeRow { work_type: string; name: string; chargeable: boolean; minutes: number; value: number }
export const getWorkTypes = (from: string, to: string) =>
  call<WorkTypeRow>('fin_work_types', { p_from: from, p_to: to }, ['minutes', 'value'])

export interface FeeEarnerRow {
  staff_id: string; display_name: string; initials: string; role: string; working_days: number; target_hours: number
  chargeable_minutes: number; nonchargeable_minutes: number; utilisation_pct: number | null
  recorded_value: number; billed_recorded: number; billed_value: number; realisation_pct: number | null
}
export const getFeeEarners = (from: string, to: string, staffId?: string) =>
  call<FeeEarnerRow>('fin_fee_earners', { p_from: from, p_to: to, p_staff: staffId ?? null },
    ['working_days', 'target_hours', 'chargeable_minutes', 'nonchargeable_minutes', 'utilisation_pct',
     'recorded_value', 'billed_recorded', 'billed_value', 'realisation_pct'])

export interface BillingTargetRow {
  row_kind: 'person' | 'unattributed' | 'firm'; staff_id: string | null; display_name: string
  annual_target: number; pro_rata_target: number; billed_ytd: number; variance: number; pct_of_target: number | null
  fy_start: string; fy_end: string
}
export const getBillingTarget = (asAt: string) =>
  call<BillingTargetRow>('fin_billing_target', { p_as_at: asAt },
    ['annual_target', 'pro_rata_target', 'billed_ytd', 'variance', 'pct_of_target'])

const AGE = ['current_amt', 'd1_30', 'd31_60', 'd61_90', 'd90_plus']
export interface DebtorRow {
  invoice_id: string; number: string; client_id: string; client_name: string; matter_id: string; matter_number: string
  invoice_date: string; due_date: string; total: number; paid: number; owing: number; days_past_due: number
  current_amt: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number
}
export const getDebtors = (asAt: string) =>
  call<DebtorRow>('fin_debtors', { p_as_at: asAt }, ['total', 'paid', 'owing', 'days_past_due', ...AGE])

export interface DebtorClientRow {
  client_id: string; client_name: string; invoices: number; owing: number
  current_amt: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number
}
export const getDebtorsByClient = (asAt: string) =>
  call<DebtorClientRow>('fin_debtors_by_client', { p_as_at: asAt }, ['invoices', 'owing', ...AGE])

export interface WipTrustRow {
  matter_id: string; matter_number: string; title: string; client_name: string; status: string
  wip: number; draft_amount: number; owing: number; trust_balance: number; trust_covers: boolean
}
export const getWipTrust = () =>
  call<WipTrustRow>('fin_wip_trust', {}, ['wip', 'draft_amount', 'owing', 'trust_balance'])

export interface RealisationMatterRow {
  matter_id: string; matter_number: string; title: string; client_name: string
  recorded: number; billed: number; collected: number; write_downs: number; write_ups: number; realisation_pct: number | null
}
export const getRealisationMatters = (from: string, to: string) =>
  call<RealisationMatterRow>('fin_realisation_matters', { p_from: from, p_to: to },
    ['recorded', 'billed', 'collected', 'write_downs', 'write_ups', 'realisation_pct'])

export interface RealisationStaffRow {
  staff_id: string; display_name: string; recorded: number; billed: number; collected: number
  write_downs: number; write_ups: number; realisation_pct: number | null
}
export const getRealisationStaff = (from: string, to: string) =>
  call<RealisationStaffRow>('fin_realisation_staff', { p_from: from, p_to: to },
    ['recorded', 'billed', 'collected', 'write_downs', 'write_ups', 'realisation_pct'])

export interface InvoiceListRow {
  invoice_id: string; number: string; invoice_date: string; due_date: string; client_name: string; matter_id: string
  matter_number: string; fees_ex_gst: number; disb_ex_gst: number; gst: number; total: number; status: string
}
export const getInvoices = (from: string, to: string) =>
  call<InvoiceListRow>('fin_invoices', { p_from: from, p_to: to }, ['fees_ex_gst', 'disb_ex_gst', 'gst', 'total'])

export interface ReceiptRow {
  payment_id: string; paid_on: string; invoice_id: string; invoice_number: string; client_name: string
  matter_id: string; matter_number: string; method: string; reference: string; amount: number
}
export const getReceipts = (from: string, to: string) =>
  call<ReceiptRow>('fin_receipts', { p_from: from, p_to: to }, ['amount'])

export interface WeeklyCell { staff_id: string; display_name: string; work_date: string; minutes: number; value: number }
export const getWeeklyGrid = (week: string) => call<WeeklyCell>('fin_weekly_grid', { p_week: week }, ['minutes', 'value'])

export interface WeeklySummary {
  week_start: string; value_recorded: number; invoices_posted: number; invoices_fees: number; invoices_total: number
  cash_received: number; matters_opened: number; trust_in: number; trust_out: number
}
export const getWeeklySummary = async (week: string) =>
  (await call<WeeklySummary>('fin_weekly_summary', { p_week: week },
    ['value_recorded', 'invoices_posted', 'invoices_fees', 'invoices_total', 'cash_received', 'matters_opened', 'trust_in', 'trust_out']))[0]

// ---------------------------------------------------------------- helpers
export const sum = <T,>(rows: T[], f: (r: T) => number | null | undefined) => rows.reduce((s, r) => s + (f(r) ?? 0), 0)

export function pct(n: number | null | undefined): string {
  return n === null || n === undefined ? '' : `${n.toFixed(1)}%`
}

/** Ratio of two figures as a percentage, null when the base is nil. */
export function ratio(a: number, b: number): number | null {
  return b > 0 ? Math.round((a / b) * 1000) / 10 : null
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
export function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const blob = new Blob(['﻿' + toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Default ranges: this month, and the Australian financial year (1 July) to today. */
export function monthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  const p = (n: number) => String(n).padStart(2, '0')
  return { from: `${y}-${p(m)}-01`, to: `${y}-${p(m)}-${p(last)}` }
}
export function fyStart(today: string): string {
  const [y, m] = today.split('-').map(Number)
  return `${m < 7 ? y - 1 : y}-07-01`
}
