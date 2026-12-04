/* eslint-disable @typescript-eslint/no-explicit-any */
// Pure mappers: rows from our tables -> the JSON CadenaX's screens read. No database calls here (tested with fake rows).
import { hours, num, round2 } from './core'

export const ENVIRONMENT = 'Production'

// ---------------------------------------------------------------- statuses
// Our entry status -> MatterX's raw time-entry status (XML-encoded, as CadenaX receives it).
// draft = Draft; posted = Ready to Invoice (posted to WIP, not billed); posted but not billable = Posted (Unbillable);
// billed = Invoiced; written off = Posted (Unbillable) (off WIP, not billed). We have no "Pending Approval".
export function timeStatusRaw(status: string, billable: boolean): string {
  if (status === 'draft') return 'Draft'
  if (status === 'billed') return 'Invoiced'
  if (status === 'written_off' || !billable) return 'Posted_x0020__x0028_Unbillable_x0029_'
  return 'Ready_x0020_to_x0020_Invoice'
}

export const decodeStatus = (s: string): string =>
  String(s ?? '').replace(/_x0020_/g, ' ').replace(/_x0028_/g, '(').replace(/_x0029_/g, ')').replace(/\s+/g, ' ').trim()

const MATTER_STATUS: Record<string, string> = { open: 'Open', on_hold: 'On Hold', closed: 'Closed' }
export const matterStatus = (s: string): string => MATTER_STATUS[s] ?? s

// ---------------------------------------------------------------- staff and permissions
export interface StaffRow { id: string; email: string; display_name: string; initials: string; role: string }
export interface DbPerms { billing: string; trust: string; finance: boolean; others_time: boolean; setup: boolean }

/** CadenaX's permission switches from our my_permissions(). Everyone may write their own time; all staff can read all time. */
export function cxPerms(p: DbPerms) {
  const billing = ['none', 'read', 'prepare', 'post'].includes(p.billing) ? p.billing : 'none'
  return {
    ownTime: 'write',
    othersTime: p.others_time ? 'write' : 'read',
    execFinance: !!p.finance,
    policies: 'read',
    billing,
    disbursements: billing === 'prepare' || billing === 'post' ? 'write' : billing === 'read' ? 'read' : 'none',
    managePermissions: !!p.setup,
    source: 'file',
    stale: false,
    problem: null,
  }
}

export function cxMe(s: StaffRow, p: DbPerms) {
  const perms = cxPerms(p)
  return {
    name: s.display_name,
    userId: s.email,
    resourceNumber: s.initials,
    email: s.email,
    canSeeStats: true,
    canSeeFinance: perms.execFinance,
    permissions: perms,
    environment: ENVIRONMENT,
  }
}

// ---------------------------------------------------------------- matters
// Matter folders: one hard-coded SharePoint library, folders named as MatterX named them
// ("<client> - <matter title> - <matter number>"). A matter's own sharepoint_url wins.
export { MATTERS_LIBRARY, matterFolderUrl } from '../../src/lib/logic'
import { matterFolderUrl } from '../../src/lib/logic'

export interface MatterRow {
  id: string; number: string; title: string; status: string; billing_basis?: string; opened_on?: string
  sharepoint_url?: string | null; estimate_amount?: number | null
  clients?: { number?: string; name?: string } | null
  responsible?: { display_name?: string; initials?: string } | null
}

/** A matter as MatterX's matter list sends it (matters?q=, favourites). */
export function cxMatter(m: MatterRow) {
  return {
    number: m.number,
    description: m.title,
    customerName: m.clients?.name ?? '',
    customerNumber: m.clients?.number ?? '',
    status: matterStatus(m.status),
    managerName: m.responsible?.display_name ?? '',
    assignedName: m.responsible?.display_name ?? '',
    openDate: m.opened_on ?? '',
    sharepointUrl: matterFolderUrl(m),
    webUrl: matterFolderUrl(m),
  }
}

/** matters?q=: every word in "number description client", open matters, number descending, 25 at most. */
export function searchMatters(rows: MatterRow[], q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.join('').length < 2) return []
  return rows
    .filter((m) => m.status !== 'closed')
    .filter((m) => { const hay = `${m.number} ${m.title} ${m.clients?.name ?? ''}`.toLowerCase(); return words.every((w) => hay.includes(w)) })
    .sort((a, b) => (a.number < b.number ? 1 : a.number > b.number ? -1 : 0))
    .slice(0, 25)
    .map(cxMatter)
}

// ---------------------------------------------------------------- time entries
export interface TimeRow {
  id: string; matter_id: string; staff_id: string; work_date: string; minutes: number; narration: string
  rate: number | string; amount: number | string; billable: boolean; status: string; invoice_id: string | null
  work_type: string | null; created_at?: string
  matters?: { number: string; title: string; billing_basis?: string; clients?: { name?: string } | null } | null
  staff?: { initials?: string; display_name?: string; email?: string } | null
}

/** A time entry as MatterX's timeEntries API sends it (quantity in minutes, uomCode MIN). */
export function cxTime(t: TimeRow) {
  return {
    '@odata.etag': '',
    id: t.id,
    entryNumber: null,
    userId: t.staff?.email ?? '',
    resourceNumber: t.staff?.initials ?? '',
    postingDate: t.work_date,
    matterNumber: t.matters?.number ?? '',
    workTypeCode: t.work_type ?? '',
    uomCode: 'MIN',
    quantity: t.minutes,
    description: t.narration,
    status: timeStatusRaw(t.status, t.billable),
    billable: t.billable,
    amount: num(t.amount),
    postingError: '',
    stageId: '',
    matterDescription: t.matters?.title ?? '',
    customerName: t.matters?.clients?.name ?? '',
  }
}

export interface Actor { staffId: string; othersTime: boolean; billPrepare: boolean }

/** Why an entry can't be moved or reverted here ("" when it can). Mirrors move_time_entries / revert_time_to_draft. */
export function timeWhy(t: Pick<TimeRow, 'status' | 'invoice_id' | 'staff_id'>, a: Actor): string {
  if (t.status === 'billed') return 'Invoiced: on a posted invoice.'
  if (t.status === 'written_off') return 'Written off.'
  if (t.invoice_id) return 'On a draft invoice: take it off the draft first.'
  if (t.status === 'draft' && t.staff_id !== a.staffId && !a.othersTime)
    return "Someone else's entry: only people who may change other people's time can move it."
  if (t.status === 'posted' && !a.billPrepare) return 'Posted time can be moved or reverted only by people who can prepare bills.'
  return ''
}

/** One row of matter/time. */
export function cxMatterTime(t: TimeRow, a: Actor) {
  const { '@odata.etag': _e, matterDescription: _d, customerName: _c, ...base } = cxTime(t)
  const why = timeWhy(t, a)
  const canMove = !why
  return {
    ...base,
    resourceName: t.staff?.display_name || t.staff?.initials || '',
    statusText: decodeStatus(base.status),
    hours: hours(t.minutes),
    mine: t.staff_id === a.staffId,
    canMove,
    canRevert: canMove && t.status === 'posted',
    why,
    fixedFee: t.matters?.billing_basis === 'fixed',
  }
}

// ---------------------------------------------------------------- timer
export interface TimerRowDb { staff_id: string; matter_id: string | null; narration: string; started_at: string | null; elapsed_seconds: number }

/** Minutes billed for a timer: up to the next 6 minutes, at least 6, at most a day. */
export const billedMins = (elapsed: number): number => Math.min(1440, Math.max(6, Math.ceil(elapsed / 360) * 6))

export function cxTimer(t: TimerRowDb | null, matterNumber: string | null, workTypeCode: string | null, nowMs = Date.now()) {
  const now = Math.floor(nowMs / 1000)
  if (!t) return { active: false, running: false, elapsed: 0, billedMins: 0, now }
  const since = t.started_at ? Math.floor(Date.parse(t.started_at) / 1000) : null
  const elapsed = num(t.elapsed_seconds) + (since ? Math.max(0, now - since) : 0)
  return {
    active: true,
    running: since !== null,
    elapsed,
    billedMins: billedMins(elapsed),
    now,
    started: now - elapsed,
    since: since ?? undefined,
    accum: num(t.elapsed_seconds),
    environment: ENVIRONMENT,
    matterNumber,
    description: t.narration || null,
    workTypeCode,
  }
}

// ---------------------------------------------------------------- blocks (kept in this browser, as CadenaX keeps them on the computer)
export interface Block {
  lid: string; date: string; start: number; mins: number
  matterNumber?: string; workTypeCode?: string; description?: string; entryId?: string; environment: string
}

const isInt = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi
export const isYmd = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))

export function cleanBlock(b: any, newLid: () => string): Block | string {
  if (!isYmd(b?.date)) return 'Bad date.'
  if (!isInt(b.start, 0, 1439) || !isInt(b.mins, 5, 1440)) return 'Bad start or length.'
  const out: Block = { lid: typeof b.lid === 'string' && b.lid ? b.lid : newLid(), date: b.date, start: b.start, mins: b.mins, environment: ENVIRONMENT }
  for (const k of ['matterNumber', 'workTypeCode', 'description', 'entryId'] as const) if (typeof b[k] === 'string') out[k] = b[k]
  return out
}

/** The week's blocks: those on an entry in the list, and unsaved ones dated in the range. */
export function weekBlocks(blocks: Block[], entryIds: Set<string>, from: string, to: string): { keep: Block[]; drop: Block[] } {
  const keep: Block[] = [], drop: Block[] = []
  for (const b of blocks) {
    if (b.entryId) {
      if (entryIds.has(b.entryId)) keep.push(b)
      else if (b.date >= from && b.date <= to) drop.push(b)
    } else if (b.date >= from && b.date <= to) keep.push(b)
  }
  return { keep, drop }
}

export const money = round2
