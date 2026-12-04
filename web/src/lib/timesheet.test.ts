import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ZOOM, MIN_BLOCK_PX, ZOOM_STEPS, clampZoom, clockLabel, gridHours, layoutDay,
  periodDays, recentDistinct, stepZoom, totals,
} from './timesheet'

describe('zoom', () => {
  it('snaps to the nearest step', () => {
    expect(clampZoom(50)).toBe(48)
    expect(clampZoom(NaN)).toBe(DEFAULT_ZOOM)
  })
  it('steps and stops at the ends', () => {
    expect(stepZoom(48, 1)).toBe(64)
    expect(stepZoom(48, -1)).toBe(32)
    expect(stepZoom(ZOOM_STEPS[0], -1)).toBe(ZOOM_STEPS[0])
    expect(stepZoom(ZOOM_STEPS[ZOOM_STEPS.length - 1], 1)).toBe(ZOOM_STEPS[ZOOM_STEPS.length - 1])
  })
})

describe('layoutDay', () => {
  it('stacks blocks from the day start', () => {
    const b = layoutDay([{ id: 'a', minutes: 60 }, { id: 'b', minutes: 30 }], 510, 480, 60)
    expect(b[0].top).toBe(30)
    expect(b[0].height).toBe(60)
    expect(b[1].top).toBe(90)
    expect(b[1].height).toBe(30)
    expect(b[1].startMin).toBe(570)
  })
  it('floors tiny blocks without overlap', () => {
    const b = layoutDay([{ id: 'a', minutes: 6 }, { id: 'b', minutes: 6 }], 480, 480, 24)
    expect(b[0].height).toBe(MIN_BLOCK_PX)
    expect(b[1].top).toBe(MIN_BLOCK_PX)
  })
})

describe('helpers', () => {
  it('gridHours covers long days', () => {
    expect(gridHours(510, 60)).toEqual({ from: 8, to: 18 })
    expect(gridHours(510, 600).to).toBe(20)
  })
  it('clockLabel', () => expect(clockLabel(510)).toBe('08:30'))
  it('recentDistinct keeps order and limit', () => {
    expect(recentDistinct(['a', 'b', 'a', 'c', 'd'], 3)).toEqual(['a', 'b', 'c'])
  })
  it('periodDays', () => {
    expect(periodDays('2026-12-03', 'day', '2026-11-30')).toEqual(['2026-12-03'])
    expect(periodDays('2026-12-03', 'week', '2026-11-30')).toHaveLength(7)
  })
  it('totals', () => {
    expect(totals([{ minutes: 30, billable: true }, { minutes: 15, billable: false }])).toEqual({ total: 45, chargeable: 30 })
  })
})
