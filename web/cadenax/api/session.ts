/* eslint-disable @typescript-eslint/no-explicit-any */
// Who is signed in: the Supabase session (Microsoft through Supabase's Azure provider), the staff row and permissions.
import { NO_AUTH, supabase } from '../../src/lib/client'
import { DEMO_SESSION } from '../../src/lib/auth'
import { setGraphUser } from '../../src/lib/graph'
import { fail, must } from './core'
import { cxMe, cxPerms, type DbPerms, type MatterRow, type StaffRow } from './shapes'

export { supabase }

interface Who { userId: string; staff: StaffRow; perms: DbPerms }
let who: Promise<Who> | null = null
let whoFor = ''

/** The signed-in staff member and their permissions; 401 without a session, 403 without a staff record. */
export async function whoami(): Promise<Who> {
  const s = NO_AUTH ? DEMO_SESSION : (await supabase.auth.getSession()).data.session
  if (!s) { who = null; return fail(401, 'signin') }
  if (!who || whoFor !== s.user.id) {
    whoFor = s.user.id
    who = (async () => {
      const staff = must(await supabase.rpc('current_staff')) as StaffRow | null
      if (!staff || !staff.id) return fail(403, `No staff record is set up for ${s.user.email ?? 'this account'}. Ask an administrator to add you under Setup, Staff.`)
      const perms = must(await supabase.rpc('my_permissions')) as DbPerms
      setGraphUser(staff.email)
      return { userId: s.user.id, staff, perms }
    })()
    who.catch(() => { who = null })
  }
  return who
}

export const me = async () => { const w = await whoami(); return cxMe(w.staff, w.perms) }
export const perms = async () => cxPerms((await whoami()).perms)
export const canBill = (p: DbPerms, level: string) => ['none', 'read', 'prepare', 'post'].indexOf(p.billing) >= ['none', 'read', 'prepare', 'post'].indexOf(level)

/** Microsoft sign-in through Supabase: the page goes to Microsoft and comes back to "/". */
export async function loginUrl() {
  const r = await supabase.auth.signInWithOAuth({
    provider: 'azure',
    options: { scopes: 'openid email profile offline_access', redirectTo: window.location.origin + '/', skipBrowserRedirect: true },
  })
  if (r.error || !r.data.url) return fail(400, r.error?.message ?? 'Microsoft sign-in could not start.')
  return { url: r.data.url }
}

export async function signout() {
  who = null
  prefs = null; prefsP = null; prefsFor = ''
  await supabase.auth.signOut()
  return { ok: true }
}

// ---------------------------------------------------------------- matters (cached for 10 minutes, as CadenaX caches its open-matter list)
export const MATTER_SELECT = 'id, number, title, status, billing_basis, opened_on, sharepoint_url, estimate_amount, fee_amount, client_id, responsible_id, clients(number, name), responsible:staff!responsible_id(display_name, initials)'
let mattersAt = 0
let mattersP: Promise<MatterRow[]> | null = null

export function allMatters(fresh = false): Promise<MatterRow[]> {
  if (fresh || !mattersP || Date.now() - mattersAt > 600_000) {
    mattersAt = Date.now()
    mattersP = (async () => must(await supabase.from('matters').select(MATTER_SELECT).order('number').limit(10000)) as any[])()
    mattersP.catch(() => { mattersP = null })
  }
  return mattersP
}

/** The matter with this number (404 when there is none). */
export async function matterByNumber(number: string): Promise<MatterRow & Record<string, any>> {
  const n = (number ?? '').trim()
  if (!n) return fail(400, 'Which matter?')
  const cached = (await allMatters()).find((m) => m.number.toLowerCase() === n.toLowerCase())
  if (cached) return cached
  const row = must(await supabase.from('matters').select(MATTER_SELECT).ilike('number', n).maybeSingle()) as any
  if (!row) return fail(404, `Matter ${n} not found.`)
  mattersP = null
  return row
}

export async function matterById(id: string): Promise<(MatterRow & Record<string, any>) | undefined> {
  return (await allMatters()).find((m) => m.id === id)
}

// ---------------------------------------------------------------- staff list (names for other people's time)
let staffP: Promise<StaffRow[]> | null = null
export function allStaff(): Promise<StaffRow[]> {
  staffP ??= (async () => must(await supabase.from('staff').select('id, email, display_name, initials, role, active')) as StaffRow[])()
  staffP.catch(() => { staffP = null })
  return staffP
}
export async function staffByInitials(initials: string): Promise<StaffRow | undefined> {
  const i = initials.trim().toLowerCase()
  return (await allStaff()).find((s) => s.initials.toLowerCase() === i)
}

// ---------------------------------------------------------------- per-person settings (CadenaX keeps them on the computer)
// Held in user_prefs so they follow the person to any browser. Loaded once per sign-in; reads are then synchronous
// from the cache and writes update the cache at once and save in the background.
let prefs: Map<string, unknown> | null = null
let prefsP: Promise<void> | null = null
let prefsFor = ''
async function loadPrefs(staffId: string): Promise<void> {
  if (prefsFor !== staffId) { prefs = null; prefsP = null; prefsFor = staffId }
  prefsP ??= (async () => {
    const rows = must(await supabase.from('user_prefs').select('key, value')) as { key: string; value: unknown }[]
    prefs = new Map(rows.map((r) => [r.key, r.value]))
  })()
  prefsP.catch(() => { prefsP = null })
  return prefsP
}
/** The settings key for `name`; also makes sure this person's settings are loaded. */
export async function localKey(name: string): Promise<string> {
  const id = (await whoami()).staff.id
  await loadPrefs(id)
  return name
}
export function readLocal<T>(key: string, fallback: T): T {
  if (prefs?.has(key)) return prefs.get(key) as T
  // Earlier builds kept these in this browser: take that value over once.
  try {
    const old = localStorage.getItem(`cx.${key}.${prefsFor}`)
    if (old !== null) { const v = JSON.parse(old) as T; writeLocal(key, v); localStorage.removeItem(`cx.${key}.${prefsFor}`); return v }
  } catch { /* unreadable: ignore */ }
  return fallback
}
export function writeLocal(key: string, v: unknown): Promise<void> {
  prefs?.set(key, v)
  return Promise.resolve(supabase.from('user_prefs').upsert({ key, value: v ?? null }, { onConflict: 'staff_id,key' }))
    .then(({ error }) => { if (error) console.error('Could not save setting ' + key + ': ' + error.message) })
}

export const today = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
