import { describe, expect, it } from 'vitest'
import { cxDraft, cxEstimate, cxFixed, cxNote, cxUndo, cxWipLine, shortId, spread, type WipRow } from './billshapes'
import { splitLines } from './billing'
import { bucketOf, monthsBetween, trustLedger } from './finance'
import { cxDisbEntry, cxSoftDraft, resourceOf } from './disb'
import { datesBetween, fyOf, isWeekday, period } from './stats'

const staff = [{ id: 'S1', initials: 'TP', display_name: 'TEST Person' }, { id: 'S2', initials: 'TO', display_name: 'TEST Other' }]
const wip = (over: Partial<WipRow> = {}): WipRow => ({
  kind: 'time', id: 'abcdef12-0000-4000-8000-000000000001', matter_id: 'M1', staff_id: 'S1', item_date: '2026-11-02', minutes: 90,
  description: 'TEST drafting', rate: '400', recorded: '600', adjustment: '-100', net: '500', status: 'posted', invoice_id: null, work_type: 'DRAFTING', billable: true,
  ...over,
})

describe('WIP lines', () => {
  it('shapes a time line with hours, rate and adjustment', () => {
    expect(cxWipLine(wip(), staff, false)).toMatchObject({
      id: wip().id, entryNumber: 'abcdef12', date: '2026-11-02', resourceName: 'TEST Person', resourceNumber: 'TP', quantity: 1.5, unitPrice: 400,
      type: 'Time', status: 'Open', originalAmount: 600, amountToInvoice: 500, writtenOff: 100, tickable: true, underFixed: false,
    })
  })
  it('a line on a draft is not tickable; fixed-fee time sits under the fee', () => {
    expect(cxWipLine(wip({ invoice_id: 'I1' }), staff, false)).toMatchObject({ status: 'On Draft Invoice', tickable: false })
    expect(cxWipLine(wip(), staff, true)).toMatchObject({ underFixed: true, tickable: false })
    expect(cxWipLine(wip({ kind: 'disbursement', minutes: null, rate: null }), staff, true)).toMatchObject({ type: 'Disbursement', quantity: null, underFixed: false })
  })
  it('short ids stand in for entry numbers', () => expect(shortId('12345678-aaaa')).toBe('12345678'))
})

describe('estimate', () => {
  it('none without an estimate', () => expect(cxEstimate(null, 1, 2, 3)).toBeNull())
  it('used, percentage, target and alert', () => {
    expect(cxEstimate('10000', 4000, 2000, 1600)).toEqual({ budget: 10000, used: 7600, pct: 76, remaining: 2400, target: 6400, alert: 75, source: 'matter' })
    expect(cxEstimate(1000, 1000, 0, 500)?.alert).toBe(100)
    expect(cxEstimate(1000, 0, 800, 500)?.target).toBe(0)
  })
})

describe('drafts, notes, undo', () => {
  it('a draft with its lines in order, comments without figures', () => {
    const d = cxDraft({ id: 'I1', number: null, matter_id: 'M1', status: 'draft', invoice_date: null, due_date: null, fees_ex_gst: '900', disb_ex_gst: '100', gst: '100', total: '1100' }, [
      { id: 'L2', invoice_id: 'I1', sort: 5, kind: 'comment', description: 'TEST note', minutes: null, amount_ex_gst: 0 },
      { id: 'L1', invoice_id: 'I1', sort: 1, kind: 'time', description: 'TEST work', minutes: 120, amount_ex_gst: '900' },
    ], 'TEST Client')
    expect(d).toMatchObject({ id: 'I1', invoiceNumber: '(draft)', amountExclTax: 1000, amountInclTax: 1100, customerName: 'TEST Client' })
    expect(d.matterDraftInvoiceLines.map((l) => [l.id, l.type, l.quantity, l.unitPrice, l.amountExclTax])).toEqual([['L1', 'Time', 2, 450, 900], ['L2', 'Comment', null, null, 0]])
  })
  it('notes and the undo batch', () => {
    expect(cxNote({ id: 'N1', description: 'TEST chase', status: 'done', created_at: '2026-12-01T00:00:00Z' })).toEqual({ id: 'N1', text: 'TEST chase', done: true, at: '2026-12-01T00:00:00Z' })
    const u = cxUndo([{ id: 'A1', batch_id: 'B1', time_entry_id: 'abcdef12-x', disbursement_id: null, amount: '-25.5', created_at: '2026-12-01T00:00:00Z' }])
    expect(u).toMatchObject({ batch: 'B1', items: [{ entryNumber: 'abcdef12', kind: 'writeDown', amount: 25.5, ledgerEntryNo: 'A1' }] })
    expect(cxUndo([])).toBeNull()
  })
})

describe('fixed fees', () => {
  it('spreads to the cent, odd cents on the largest', () => {
    expect(spread(100, [1, 1, 1])).toEqual([33.34, 33.33, 33.33])
    expect(spread(10, [0, 0])).toEqual([0, 0])
    expect(spread(1000, [600, 400])).toEqual([600, 400])
  })
  it('the arrangement: fee, billed, time under it and the team credit', () => {
    const f = cxFixed({ id: 'M1', number: 'TEST001', status: 'open' }, 3000, 1000, 500,
      [wip({ recorded: '600', minutes: 60 }), wip({ id: 'x2', staff_id: 'S2', recorded: '1800', minutes: 180 })], staff)
    expect(f).toMatchObject({ fee: 3000, invoiced: 1000, draft: 500, remaining: 1500, hours: 4, timeValue: 2400, effectiveRate: 750, overUnder: 600, status: 'Open' })
    expect(f.team).toEqual([{ number: 'TP', name: 'TEST Person', timeValue: 600, hours: 1, credit: 750 }, { number: 'TO', name: 'TEST Other', timeValue: 1800, hours: 3, credit: 2250 }])
  })
})

describe('invoice note lines', () => {
  it('wraps paragraphs at 100 characters and cuts long words', () => {
    const long = 'x'.repeat(130)
    expect(splitLines(`TEST first line\n\n${'word '.repeat(30).trim()}\n${long}`)).toEqual([
      'TEST first line', 'word '.repeat(20).trim(), 'word '.repeat(10).trim(), 'x'.repeat(100), 'x'.repeat(30),
    ])
    expect(splitLines('  \n ')).toEqual([])
  })
})

describe('finance helpers', () => {
  it('months and age buckets', () => {
    expect(monthsBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
    expect([0, 30, 31, 60, 61, 90, 91].map(bucketOf)).toEqual([0, 0, 1, 1, 2, 2, 3])
  })
  it('trust ledger newest first with running balance', () => {
    const l = trustLedger([
      { txn_no: 1, txn_date: '2026-11-01', kind: 'receipt', receipt_no: 'R1', description: 'TEST deposit', amount: '1000' },
      { txn_no: 2, txn_date: '2026-11-20', kind: 'transfer_to_office', receipt_no: null, description: '', counterparty: 'TEST Firm', amount: '-400' },
    ], 'TEST001')
    expect(l.map((x) => [x.documentType, x.documentNo, x.amount, x.runningBalance, x.description])).toEqual([
      ['Transfer to office', '2', -400, 600, 'TEST Firm'], ['Receipt', 'R1', 1000, 1000, 'TEST deposit'],
    ])
  })
})

describe('disbursements', () => {
  const d = { id: '0badc0de-1', kind: 'hard', gst: '10', amount_ex_gst: '100', incurred_on: '2026-12-01', description: 'TEST search fee', status: 'posted', invoice_id: null,
    billable: true, supplier: 'TEST Registry', supplier_ref: 'INV-1', created_at: '2026-12-01T00:00:00Z', matters: { number: 'TEST001' } }
  it('kind and GST give the resource', () => {
    expect(resourceOf({ kind: 'soft', gst: 0 })).toBe('SOFT-NOGST')
    expect(resourceOf({ kind: 'hard', gst: '1.00' })).toBe('HARD')
  })
  it('a posted entry and a draft', () => {
    expect(cxDisbEntry(d)).toMatchObject({ entryNumber: '0badc0de', kind: 'Hard', status: 'Open', amount: 100, supplierInvoice: 'INV-1', cancellable: true, resourceName: 'TEST Registry' })
    expect(cxDisbEntry({ ...d, status: 'billed', invoice_id: 'I1' })).toMatchObject({ status: 'Invoiced', cancellable: false })
    expect(cxSoftDraft({ ...d, status: 'draft' }, 'test@example.test')).toMatchObject({ matter: 'TEST001', resource: 'HARD', amount: 100, vendor: 'TEST Registry', vendorInvoiceNo: 'INV-1' })
  })
})

describe('stats periods', () => {
  const q = (o: Record<string, string>) => (k: string) => o[k] ?? ''
  it('a month, or a from-to range', () => {
    expect(period(q({ month: '2026-02' }))).toEqual({ from: '2026-02-01', to: '2026-02-28', month: '2026-02', wholeMonth: true })
    expect(period(q({ from: '2026-12-01', to: '2026-12-31' })).wholeMonth).toBe(true)
    expect(() => period(q({ from: '2026-12-05', to: '2026-12-01' }))).toThrow('ends before')
    expect(() => period(q({ month: 'x' }))).toThrow('Bad month')
  })
  it('weekdays and the financial year', () => {
    expect(datesBetween('2026-12-04', '2026-12-07').filter(isWeekday)).toEqual(['2026-12-04', '2026-12-07'])
    expect(fyOf(new Date(2026, 11, 4))).toBe(2027)
    expect(fyOf(new Date(2026, 5, 30))).toBe(2026)
  })
})
