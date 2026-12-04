import { describe, expect, it } from 'vitest'
import { actionSets, daysBetween, estimateUse, rangeTick, timeTotals, whyLocked, type MatterTimeEntry, type TimeActor } from './matter'

const entry = (id: string, over: Partial<MatterTimeEntry> = {}): MatterTimeEntry => ({
  id, matter_id: 'm', staff_id: 'me', work_date: '2026-12-01', minutes: 60, narration: '', rate: 400, amount: 400,
  billable: true, status: 'draft', invoice_id: null, work_type: null, staff: null, ...over,
})
const me: TimeActor = { staffId: 'me', othersTime: false, billPrepare: true }

describe('matter view helpers', () => {
  it('estimate levels at 75 / 90 / 100%', () => {
    expect(estimateUse(null, 1, 1)).toBeNull()
    expect(estimateUse(1000, 700, 0)?.level).toBeNull()
    expect(estimateUse(1000, 500, 250)?.level).toBe('amber')
    expect(estimateUse(1000, 900, 0)?.level).toBe('orange')
    const over = estimateUse(1000, 800, 300)!
    expect(over.level).toBe('red')
    expect(over.left).toBe(-100)
  })

  it('locks billed, written-off, invoiced and other people\'s entries', () => {
    expect(whyLocked(entry('a'), me)).toBeNull()
    expect(whyLocked(entry('a', { status: 'billed' }), me)).toMatch(/Billed/)
    expect(whyLocked(entry('a', { status: 'written_off' }), me)).toMatch(/Written off/)
    expect(whyLocked(entry('a', { status: 'posted', invoice_id: 'i' }), me)).toMatch(/draft invoice/)
    expect(whyLocked(entry('a', { staff_id: 'other' }), me)).toMatch(/Someone else/)
    expect(whyLocked(entry('a', { staff_id: 'other' }), { ...me, othersTime: true })).toBeNull()
    expect(whyLocked(entry('a', { status: 'posted' }), { ...me, billPrepare: false })).toMatch(/prepare bills/)
  })

  it('splits ticked entries by action', () => {
    const s = actionSets([entry('d'), entry('p', { status: 'posted' }), entry('b', { status: 'billed' })], me)
    expect(s.move.map((e) => e.id)).toEqual(['d', 'p'])
    expect(s.revert.map((e) => e.id)).toEqual(['p'])
    expect(s.post.map((e) => e.id)).toEqual(['d'])
    expect(s.remove.map((e) => e.id)).toEqual(['d'])
  })

  it('shift-click ticks a range of selectable rows, either direction', () => {
    const order = ['a', 'b', 'c', 'd', 'e']
    const sel = new Set(['a', 'b', 'd', 'e'])
    expect([...rangeTick(order, sel, new Set(['a']), 'a', 'e', true)].sort()).toEqual(['a', 'b', 'd', 'e'])
    expect([...rangeTick(order, sel, new Set(['a', 'b', 'd', 'e']), 'e', 'b', false)].sort()).toEqual(['a'])
    expect([...rangeTick(order, sel, new Set(), null, 'd', true)]).toEqual(['d'])
    expect([...rangeTick(order, sel, new Set(), 'gone', 'd', true)]).toEqual(['d'])
  })

  it('totals count billable amount only', () => {
    const t = timeTotals([entry('a'), entry('b', { billable: false, minutes: 30, amount: 200 })])
    expect(t).toEqual({ count: 2, minutes: 90, amount: 400 })
  })

  it('days between ISO dates', () => {
    expect(daysBetween('2026-11-30', '2026-12-04')).toBe(4)
  })
})
