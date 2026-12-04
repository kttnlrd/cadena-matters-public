/* eslint-disable @typescript-eslint/no-explicit-any */
// Pure mappers for the billing screen: wip_items, invoices, invoice_lines, matter_tasks, wip_adjustments -> CadenaX's shapes.
import { hours, num, round2 } from './core'

/** Our WIP items have no entry numbers: the first 8 characters of the id stand in (and are looked up by prefix). */
export const shortId = (id: string): string => String(id ?? '').slice(0, 8)

export interface WipRow {
  kind: 'time' | 'disbursement'; id: string; matter_id: string; staff_id: string | null; item_date: string; minutes: number | null
  description: string; rate: number | string | null; recorded: number | string; adjustment: number | string; net: number | string
  status: string; invoice_id: string | null; work_type: string | null; billable: boolean
}

/** One WIP line of the bill (CadenaX: a MatterX write-off row joined to its WIP entry). */
export function cxWipLine(r: WipRow, staff: { id: string; initials: string; display_name: string }[], fixedBasis: boolean) {
  const s = staff.find((x) => x.id === r.staff_id)
  const open = r.invoice_id === null
  const underFixed = fixedBasis && r.kind === 'time'
  return {
    id: r.id,
    wipId: r.id,
    entryNumber: shortId(r.id),
    date: r.item_date,
    resourceNumber: s?.initials ?? '',
    resourceName: s?.display_name ?? s?.initials ?? '',
    workTypeCode: r.work_type,
    description: r.description,
    quantity: r.kind === 'time' ? hours(r.minutes) : null,
    unitPrice: r.kind === 'time' ? num(r.rate) : null,
    type: r.kind === 'time' ? 'Time' : 'Disbursement',
    status: open ? 'Open' : 'On Draft Invoice',
    originalAmount: num(r.recorded),
    amountToInvoice: num(r.net),
    openPool: num(r.net),
    writtenOff: num(r.adjustment) < 0 ? -num(r.adjustment) : 0,
    rateAdjustment: null,
    fixedFee: false,
    underFixed,
    tickable: open && !underFixed,
  }
}

/** The matter's estimate as CadenaX shows it: used = unbilled WIP + draft + invoiced (ex GST); null without one. */
export function cxEstimate(estimate: number | string | null | undefined, openWip: number, draftEx: number, invoicedEx: number) {
  const budget = num(estimate)
  if (!(budget > 0)) return null
  const used = round2(openWip + draftEx + invoicedEx)
  const pct = Math.round(used / budget * 1000) / 10
  return {
    budget, used, pct, remaining: round2(budget - used), target: Math.max(0, round2(budget - draftEx - invoicedEx)),
    alert: pct >= 100 ? 100 : pct >= 90 ? 90 : pct >= 75 ? 75 : null, source: 'matter',
  }
}

export interface InvoiceRow {
  id: string; number: string | null; matter_id: string; status: string; invoice_date: string | null; due_date: string | null
  fees_ex_gst: number | string; disb_ex_gst: number | string; gst: number | string; total: number | string; created_at?: string
}
export interface LineRow {
  id: string; invoice_id: string; sort: number; kind: string; description: string; minutes: number | null; amount_ex_gst: number | string
}

const LINE_TYPE: Record<string, string> = { time: 'Time', disbursement: 'Disbursement', fixed_fee: 'Fixed fee', cap_adjustment: 'Fee cap adjustment', comment: 'Comment' }

/** A draft invoice with its lines (CadenaX: matterDraftInvoices expanded). Drafts have no number until posted. */
export function cxDraft(i: InvoiceRow, lines: LineRow[], customerName: string) {
  return {
    id: i.id,
    invoiceNumber: i.number ?? '(draft)',
    amountExclTax: round2(num(i.fees_ex_gst) + num(i.disb_ex_gst)),
    amountInclTax: num(i.total),
    customerName,
    matterDraftInvoiceLines: [...lines].sort((a, b) => a.sort - b.sort).map((l) => ({
      id: l.id,
      lineNo: l.sort,
      type: LINE_TYPE[l.kind] ?? l.kind,
      description: l.description,
      quantity: l.kind === 'time' ? hours(l.minutes) : l.kind === 'comment' ? null : 1,
      unitPrice: l.kind === 'time' ? (num(l.minutes) ? round2(num(l.amount_ex_gst) / (num(l.minutes) / 60)) : null) : l.kind === 'comment' ? null : num(l.amount_ex_gst),
      amountExclTax: num(l.amount_ex_gst),
    })),
  }
}

export const cxNote = (t: { id: string; description: string; status: string; created_at: string }) =>
  ({ id: t.id, text: t.description, done: t.status === 'done', at: t.created_at })

/** The last write-down / write-up batch, for Undo. */
export function cxUndo(rows: { id: string; batch_id: string; time_entry_id: string | null; disbursement_id: string | null; amount: number | string; created_at: string }[]) {
  if (!rows.length) return null
  return {
    batch: rows[0].batch_id,
    at: rows[0].created_at,
    target: null,
    items: rows.map((r) => ({
      id: (r.time_entry_id ?? r.disbursement_id) as string,
      entryNumber: shortId((r.time_entry_id ?? r.disbursement_id) as string),
      kind: num(r.amount) < 0 ? 'writeDown' : 'writeUp',
      amount: Math.abs(num(r.amount)),
      ledgerEntryNo: r.id,
    })),
  }
}

/** Split an amount across people by weight, to the cent, odd cents on the largest. */
export function spread(total: number, weights: number[]): number[] {
  const cents = Math.round(total * 100), sum = weights.reduce((s, w) => s + w, 0)
  if (!weights.length) return []
  if (sum <= 0) return weights.map(() => 0)
  const out = weights.map((w) => Math.floor(cents * w / sum))
  let left = cents - out.reduce((s, v) => s + v, 0)
  const order = weights.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1])
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k]]++
  return out.map((c) => c / 100)
}

/** A fixed-fee matter as one CadenaX fee arrangement: fee, billed so far, time recorded under it and who did it. */
export function cxFixed(m: { id: string; number: string; status: string }, fee: number, invoiced: number, draft: number,
  time: WipRow[], staff: { id: string; initials: string; display_name: string }[]) {
  const by = new Map<string, { hours: number; timeValue: number }>()
  for (const t of time) {
    const k = t.staff_id ?? ''
    const v = by.get(k) ?? { hours: 0, timeValue: 0 }
    v.hours += num(t.minutes) / 60; v.timeValue += num(t.recorded)
    by.set(k, v)
  }
  const people = [...by.entries()]
  const credits = spread(fee, people.map(([, v]) => v.timeValue))
  const hrs = round2(people.reduce((s, [, v]) => s + v.hours, 0)), value = round2(people.reduce((s, [, v]) => s + v.timeValue, 0))
  return {
    id: m.id, matterNumber: m.number, matterName: '', customerName: '', description: 'Fixed fee', status: m.status === 'closed' ? 'Closed' : 'Open',
    fee: round2(fee), invoiced: round2(invoiced), draft: round2(draft), remaining: round2(fee - invoiced - draft),
    hours: hrs, timeValue: value, effectiveRate: hrs ? round2(fee / hrs) : null, overUnder: round2(fee - value),
    team: people.map(([id, v], i) => {
      const s = staff.find((x) => x.id === id)
      return { number: s?.initials ?? '', name: s?.display_name ?? '', timeValue: round2(v.timeValue), hours: round2(v.hours), credit: credits[i] }
    }),
  }
}
