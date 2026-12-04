import { supabase } from './client'
import type { TimeEntry } from './db'
import { addDays, parseIsoDate } from './logic'

export type ViewMode = 'day' | 'week'
export type LayoutMode = 'grid' | 'list'

export interface WorkType {
  code: string
  name: string
  chargeable: boolean
}

/** A time entry with the work_type column (added in the billing migration). */
export type TsEntry = Omit<TimeEntry, 'matters'> & {
  work_type?: string | null
  matters?: { number: string; title: string; clients?: { name: string } | null } | null
}

export interface EntryInput {
  matter_id: string
  work_date: string
  minutes: number
  narration: string
  billable: boolean
  work_type: string | null
}

function fail(error: { message: string } | null): asserts error is null {
  if (error) throw new Error(error.message)
}

export async function listWorkTypes(): Promise<WorkType[]> {
  const { data, error } = await supabase
    .from('work_types')
    .select('code, name, chargeable')
    .eq('active', true)
    .order('name')
  fail(error)
  return (data ?? []) as WorkType[]
}

export async function listEntriesInRange(staffId: string, from: string, to: string): Promise<TsEntry[]> {
  const { data, error } = await supabase
    .from('time_entries')
    .select('*, matters(number, title, clients(name))')
    .eq('staff_id', staffId)
    .gte('work_date', from)
    .lte('work_date', to)
    .order('work_date')
    .order('created_at')
  fail(error)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({ ...r, rate: Number(r.rate), amount: Number(r.amount) })) as TsEntry[]
}

/** Matter ids the person most recently recorded time on, newest first. */
export async function listRecentMatterIds(staffId: string, limit = 12): Promise<string[]> {
  const { data, error } = await supabase
    .from('time_entries')
    .select('matter_id, created_at')
    .eq('staff_id', staffId)
    .order('created_at', { ascending: false })
    .limit(200)
  fail(error)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return recentDistinct((data ?? []).map((r: any) => r.matter_id as string), limit)
}

export async function insertEntry(staffId: string, e: EntryInput): Promise<string> {
  const { data, error } = await supabase.from('time_entries').insert({ ...e, staff_id: staffId }).select('id').single()
  fail(error)
  return (data as { id: string }).id
}

export async function patchEntry(id: string, e: EntryInput): Promise<void> {
  const { error } = await supabase.from('time_entries').update(e).eq('id', id)
  fail(error)
}

// ---------------------------------------------------------------- pure helpers
export function recentDistinct(ids: string[], limit: number): string[] {
  const seen: string[] = []
  for (const id of ids) {
    if (!seen.includes(id)) seen.push(id)
    if (seen.length >= limit) break
  }
  return seen
}

/** Pixels per hour. */
export const ZOOM_STEPS = [24, 32, 48, 64, 96, 128]
export const DEFAULT_ZOOM = 48

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return DEFAULT_ZOOM
  return ZOOM_STEPS.reduce((best, s) => (Math.abs(s - z) < Math.abs(best - z) ? s : best), ZOOM_STEPS[0])
}

/** Step to the next larger (dir 1) or smaller (dir -1) zoom; stays at the ends. */
export function stepZoom(z: number, dir: 1 | -1): number {
  const i = ZOOM_STEPS.indexOf(clampZoom(z))
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, i + dir))]
}

export const MIN_BLOCK_PX = 18

export interface Block {
  id: string
  top: number
  height: number
  startMin: number
}

/**
 * Stack entries from dayStartMin (minutes after midnight) in the order given.
 * Heights are minutes * pxPerHour/60, floored so tiny entries stay clickable and never overlap.
 * Tops are relative to gridStartMin.
 */
export function layoutDay(
  entries: { id: string; minutes: number }[],
  dayStartMin: number,
  gridStartMin: number,
  pxPerHour: number,
): Block[] {
  const ppm = pxPerHour / 60
  let cursor = (dayStartMin - gridStartMin) * ppm
  return entries.map((e) => {
    const height = Math.max(MIN_BLOCK_PX, e.minutes * ppm)
    const b = { id: e.id, top: cursor, height, startMin: gridStartMin + cursor / ppm }
    cursor += height
    return b
  })
}

/** Hour range to show: at least 8:00-18:00 around the day start, extended to hold the tallest day. */
export function gridHours(dayStartMin: number, maxDayMinutes: number): { from: number; to: number } {
  const from = Math.min(8, Math.floor(dayStartMin / 60))
  const to = Math.min(24, Math.max(18, Math.ceil((dayStartMin + maxDayMinutes) / 60) + 1))
  return { from, to }
}

export function clockLabel(minutesAfterMidnight: number): string {
  const h = Math.floor(minutesAfterMidnight / 60) % 24
  const m = Math.round(minutesAfterMidnight % 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function periodDays(anchorIso: string, mode: ViewMode, weekStartIso: string): string[] {
  if (mode === 'day') return [anchorIso]
  return Array.from({ length: 7 }, (_, i) => addDays(weekStartIso, i))
}

export function dayLabel(iso: string): string {
  return parseIsoDate(iso).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function totals(entries: { minutes: number; billable: boolean }[]): { total: number; chargeable: number } {
  let total = 0
  let chargeable = 0
  for (const e of entries) {
    total += e.minutes
    if (e.billable) chargeable += e.minutes
  }
  return { total, chargeable }
}

// ---------------------------------------------------------------- local preferences
export function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem('timesheet.' + key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem('timesheet.' + key, JSON.stringify(value))
  } catch {
    /* storage unavailable */
  }
}
