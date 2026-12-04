import { describe, expect, it } from 'vitest'
import {
  billedMins, cleanBlock, cxMatterTime, cxMe, cxPerms, cxTime, cxTimer, decodeStatus, searchMatters, timeStatusRaw, weekBlocks,
  type MatterRow, type TimeRow,
} from './shapes'

const staff = { id: 'S1', email: 'test.person@example.test', display_name: 'TEST Person', initials: 'TP', role: 'fee_earner' }
const perms = { billing: 'prepare', trust: 'read', finance: false, others_time: false, setup: false }

const entry = (over: Partial<TimeRow> = {}): TimeRow => ({
  id: 'E1', matter_id: 'M1', staff_id: 'S1', work_date: '2026-12-03', minutes: 90, narration: 'TEST review', rate: '400.00', amount: '600.00',
  billable: true, status: 'draft', invoice_id: null, work_type: 'ADVICE',
  matters: { number: 'TEST001', title: 'TEST matter', billing_basis: 'hourly', clients: { name: 'TEST Client' } },
  staff: { initials: 'TP', display_name: 'TEST Person', email: 'test.person@example.test' },
  ...over,
})

describe('statuses', () => {
  it('maps our statuses to MatterX raw ones', () => {
    expect(timeStatusRaw('draft', true)).toBe('Draft')
    expect(timeStatusRaw('posted', true)).toBe('Ready_x0020_to_x0020_Invoice')
    expect(timeStatusRaw('posted', false)).toBe('Posted_x0020__x0028_Unbillable_x0029_')
    expect(timeStatusRaw('billed', true)).toBe('Invoiced')
    expect(decodeStatus('Posted_x0020__x0028_Unbillable_x0029_')).toBe('Posted (Unbillable)')
  })
})

describe('me and permissions', () => {
  it('builds CadenaX permissions from ours', () => {
    expect(cxPerms(perms)).toMatchObject({ ownTime: 'write', othersTime: 'read', execFinance: false, billing: 'prepare', disbursements: 'write', managePermissions: false })
    expect(cxPerms({ ...perms, billing: 'read', others_time: true }).disbursements).toBe('read')
    expect(cxPerms({ ...perms, billing: 'none' }).disbursements).toBe('none')
  })
  it('me carries name, timekeeper and permissions', () => {
    const m = cxMe(staff, perms)
    expect(m).toMatchObject({ name: 'TEST Person', resourceNumber: 'TP', userId: 'test.person@example.test', environment: 'Production', canSeeFinance: false })
    expect(m.permissions.ownTime).toBe('write')
  })
})

describe('matters', () => {
  const rows: MatterRow[] = [
    { id: '1', number: 'TEST001', title: 'TEST advice', status: 'open', clients: { name: 'TEST Alpha Pty Ltd' }, responsible: { display_name: 'TEST Partner' } },
    { id: '2', number: 'TEST002', title: 'TEST restructure', status: 'open', clients: { name: 'TEST Beta' } },
    { id: '3', number: 'TEST003', title: 'TEST closed', status: 'closed', clients: { name: 'TEST Alpha Pty Ltd' } },
  ]
  it('searches every word, open matters only, number descending', () => {
    expect(searchMatters(rows, 'test').map((m) => m.number)).toEqual(['TEST002', 'TEST001'])
    expect(searchMatters(rows, 'alpha advice').map((m) => m.number)).toEqual(['TEST001'])
    expect(searchMatters(rows, 'a')).toEqual([])
  })
  it('shapes a matter as MatterX does', () => {
    expect(searchMatters(rows, 'TEST001')[0]).toMatchObject({ number: 'TEST001', description: 'TEST advice', customerName: 'TEST Alpha Pty Ltd', status: 'Open', managerName: 'TEST Partner' })
  })
})

describe('time entries', () => {
  it('shapes an entry with minutes as quantity', () => {
    expect(cxTime(entry())).toMatchObject({
      id: 'E1', postingDate: '2026-12-03', matterNumber: 'TEST001', workTypeCode: 'ADVICE', uomCode: 'MIN', quantity: 90,
      description: 'TEST review', status: 'Draft', amount: 600, matterDescription: 'TEST matter', customerName: 'TEST Client', resourceNumber: 'TP',
    })
  })
  it('matter view rows say what can be moved or reverted', () => {
    const me = { staffId: 'S1', othersTime: false, billPrepare: true }
    expect(cxMatterTime(entry(), me)).toMatchObject({ statusText: 'Draft', hours: 1.5, mine: true, canMove: true, canRevert: false, why: '' })
    expect(cxMatterTime(entry({ status: 'posted' }), me)).toMatchObject({ statusText: 'Ready to Invoice', canMove: true, canRevert: true })
    expect(cxMatterTime(entry({ status: 'posted', invoice_id: 'I1' }), me).canMove).toBe(false)
    expect(cxMatterTime(entry({ status: 'billed' }), me)).toMatchObject({ statusText: 'Invoiced', canMove: false })
    expect(cxMatterTime(entry({ staff_id: 'S2' }), me).canMove).toBe(false)
    expect(cxMatterTime(entry({ status: 'posted' }), { ...me, billPrepare: false }).canRevert).toBe(false)
    expect(cxMatterTime(entry({ matters: { number: 'TEST001', title: 'x', billing_basis: 'fixed' } }), me).fixedFee).toBe(true)
  })
})

describe('timer', () => {
  it('bills up to the next 6 minutes, at least 6', () => {
    expect(billedMins(1)).toBe(6)
    expect(billedMins(360)).toBe(6)
    expect(billedMins(361)).toBe(12)
    expect(billedMins(10 ** 7)).toBe(1440)
  })
  it('running and paused timers', () => {
    const now = Date.parse('2026-12-04T01:00:00Z')
    const run = cxTimer({ staff_id: 'S1', matter_id: 'M1', narration: 'TEST', started_at: '2026-12-04T00:50:00Z', elapsed_seconds: 60 }, 'TEST001', 'ADVICE', now)
    expect(run).toMatchObject({ active: true, running: true, elapsed: 660, billedMins: 12, matterNumber: 'TEST001', description: 'TEST' })
    const paused = cxTimer({ staff_id: 'S1', matter_id: null, narration: '', started_at: null, elapsed_seconds: 30 }, null, null, now)
    expect(paused).toMatchObject({ active: true, running: false, elapsed: 30, description: null })
    expect(cxTimer(null, null, null, now)).toMatchObject({ active: false, running: false, elapsed: 0, billedMins: 0 })
  })
})

describe('blocks', () => {
  it('validates as CadenaX does', () => {
    expect(cleanBlock({ date: 'x', start: 0, mins: 30 }, () => 'L')).toBe('Bad date.')
    expect(cleanBlock({ date: '2026-12-03', start: 0, mins: 3 }, () => 'L')).toBe('Bad start or length.')
    expect(cleanBlock({ date: '2026-12-03', start: 540, mins: 30, matterNumber: 'TEST001', junk: 1 }, () => 'L'))
      .toEqual({ lid: 'L', date: '2026-12-03', start: 540, mins: 30, matterNumber: 'TEST001', environment: 'Production' })
  })
  it('keeps blocks on listed entries and unsaved ones in range; drops in-range blocks whose entry has gone', () => {
    const b = (lid: string, date: string, entryId?: string) => ({ lid, date, start: 0, mins: 30, entryId, environment: 'Production' })
    const all = [b('a', '2026-12-01', 'E1'), b('b', '2026-12-02', 'GONE'), b('c', '2026-12-03'), b('d', '2026-11-01'), b('e', '2026-11-01', 'OLD')]
    const r = weekBlocks(all, new Set(['E1']), '2026-11-30', '2026-12-04')
    expect(r.keep.map((x) => x.lid)).toEqual(['a', 'c'])
    expect(r.drop.map((x) => x.lid)).toEqual(['b'])
  })
})
