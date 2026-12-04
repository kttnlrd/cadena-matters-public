import { describe, expect, it } from 'vitest'
import { buildWorklist, daysOverdue, groupBatches, sumNet, swapSorts, wipKey, type Adjustment, type WipItem } from './billing'

describe('billing helpers', () => {
  it('sums ticked net', () => {
    const items = [
      { kind: 'time', id: 'a', net: 100.1 },
      { kind: 'disbursement', id: 'b', net: 20.2 },
      { kind: 'time', id: 'c', net: 5 },
    ] as WipItem[]
    expect(sumNet(items, new Set([wipKey(items[0]), wipKey(items[1])]))).toBe(120.3)
  })
  it('days overdue', () => {
    expect(daysOverdue('2026-12-01', 10, 'posted', '2026-12-04')).toBe(3)
    expect(daysOverdue('2026-12-10', 10, 'posted', '2026-12-04')).toBe(0)
    expect(daysOverdue('2026-12-01', 0, 'posted', '2026-12-04')).toBe(0)
    expect(daysOverdue('2026-12-01', 10, 'void', '2026-12-04')).toBe(0)
  })
  it('groups adjustment batches newest first', () => {
    const rows = [
      { id: '1', batch_id: 'x', amount: -10, reason: 'r', created_by: 's', created_at: '2026-01-01T00:00:00Z' },
      { id: '2', batch_id: 'x', amount: -5.5, reason: 'r', created_by: 's', created_at: '2026-01-01T00:00:00Z' },
      { id: '3', batch_id: 'y', amount: 2, reason: 'q', created_by: 's', created_at: '2026-02-01T00:00:00Z' },
    ] as Adjustment[]
    const g = groupBatches(rows)
    expect(g.map((b) => b.batch_id)).toEqual(['y', 'x'])
    expect(g[1].total).toBe(-15.5)
    expect(g[1].count).toBe(2)
  })
  it('swaps and renumbers', () => {
    const lines = [{ id: 'a', sort: 1 }, { id: 'b', sort: 1 }, { id: 'c', sort: 3 }]
    expect(swapSorts(lines, 1, -1)).toEqual([{ id: 'b', sort: 1 }, { id: 'a', sort: 2 }, { id: 'c', sort: 3 }])
    expect(swapSorts(lines, 0, -1)).toBeNull()
  })
  it('builds worklist sorted by wip', () => {
    const w = buildWorklist([
      { matter_id: 'm1', kind: 'time', net: 100, item_date: '2026-03-01' },
      { matter_id: 'm2', kind: 'time', net: 500, item_date: '2026-02-01' },
      { matter_id: 'm1', kind: 'disbursement', net: 50, item_date: '2026-01-01' },
    ])
    expect(w[0].matter_id).toBe('m2')
    expect(w[1]).toMatchObject({ time: 100, disb: 50, oldest: '2026-01-01' })
  })
})

describe('CadenaX worklist helpers', () => {
  it('estimate alerts at 75, 90 and 100', async () => {
    const { estimateAlert } = await import('./billing')
    expect([null, 74.9, 75, 89.9, 90, 99.9, 100, 140].map((p) => estimateAlert(p))).toEqual([null, null, 75, 75, 90, 90, 100, 100])
  })
  it('filters All / My matters / Has draft', async () => {
    const { filterWorklist } = await import('./billing')
    const rows = [
      { responsible_id: 'me', draft_invoices: 0 },
      { responsible_id: 'other', draft_invoices: 2 },
      { responsible_id: null, draft_invoices: 0 },
    ]
    expect(filterWorklist(rows, 'all', 'me')).toHaveLength(3)
    expect(filterWorklist(rows, 'mine', 'me')).toEqual([rows[0]])
    expect(filterWorklist(rows, 'mine', null)).toEqual([])
    expect(filterWorklist(rows, 'drafts', 'me')).toEqual([rows[1]])
  })
  it('totals and hours', async () => {
    const { worklistTotal, hoursText } = await import('./billing')
    expect(worklistTotal({ draft_value: 0.1, posted_time: 0.2, posted_disb: 10 })).toBe(10.3)
    expect(hoursText(90)).toBe('1.5')
    expect(hoursText(0)).toBe('')
  })
  it('explains why an item did not bill', async () => {
    const { whyText } = await import('./billing')
    const base = { kind: 'time' as const, invoice_number: null, invoice_status: null }
    expect(whyText({ ...base, reason: 'draft' })).toMatch(/not posted/)
    expect(whyText({ ...base, reason: 'on_invoice', invoice_status: 'draft' })).toMatch(/draft invoice/)
    expect(whyText({ ...base, reason: 'on_invoice', invoice_number: 'INV-00007', invoice_status: 'posted' })).toBe('Billed on INV-00007')
    expect(whyText({ ...base, reason: 'outside_range' })).toMatch(/date range/)
  })
  it('firm name falls back from trading to legal name', async () => {
    const { firmDisplayName, EMPTY_FIRM } = await import('./billing')
    expect(firmDisplayName({ ...EMPTY_FIRM, legal_name: 'TEST Legal Pty Ltd' })).toBe('TEST Legal Pty Ltd')
    expect(firmDisplayName({ ...EMPTY_FIRM, legal_name: 'A', trading_name: 'B' })).toBe('B')
    expect(firmDisplayName(EMPTY_FIRM)).toMatch(/not set/)
  })
})
