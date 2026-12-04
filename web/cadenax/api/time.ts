/* eslint-disable @typescript-eslint/no-explicit-any */
// Timesheet routes: work types, time entries, week, blocks, matters, favourites, timer, setup.
import { fail, must, type Ctx, type Router } from './core'
import {
  allMatters, allStaff, canBill, localKey, matterById, matterByNumber, me, perms, readLocal, supabase, today, whoami, writeLocal,
} from './session'
import {
  billedMins, cleanBlock, cxMatter, cxMatterTime, cxTime, cxTimer, decodeStatus, isYmd, searchMatters, weekBlocks,
  type Block, type TimeRow,
} from './shapes'

export const TIME_SELECT = '*, matters(number, title, billing_basis, clients(name)), staff:staff_id(initials, display_name, email)'

// ---------------------------------------------------------------- work types
async function worktypes() {
  const rows = must(await supabase.from('work_types').select('code, name, chargeable').eq('active', true).order('code')) as any[]
  // We have no default work type: CadenaX then starts new entries on PREPARE if there is one.
  return rows.map((w) => ({ code: w.code, description: w.name, billable: !!w.chargeable, defaultWorkType: false }))
}

async function chargeable(code: string | null): Promise<boolean | undefined> {
  if (!code) return undefined
  const row = must(await supabase.from('work_types').select('chargeable').eq('code', code).maybeSingle()) as any
  if (!row) return fail(400, `Work type ${code} not found.`)
  return !!row.chargeable
}

// ---------------------------------------------------------------- time entries
async function getEntry(id: string): Promise<TimeRow> {
  const row = must(await supabase.from('time_entries').select(TIME_SELECT).eq('id', id).maybeSingle()) as TimeRow | null
  if (!row) return fail(404, 'That time entry was not found.')
  return row
}

function checkFields(b: any, required: boolean): Record<string, any> {
  const keys = ['matterNumber', 'postingDate', 'workTypeCode', 'quantity', 'description']
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(400, 'Body must be a JSON object.')
  // Our work type is optional; the other four are needed for a new entry.
  const need = required ? keys.filter((k) => k !== 'workTypeCode' && (b[k] === undefined || b[k] === null || String(b[k]).trim() === '')) : []
  if (need.length) return fail(400, `Missing: ${need.join(', ')}`)
  const out: Record<string, any> = {}
  for (const k of keys) {
    if (b[k] === undefined) continue
    if (k === 'quantity') {
      const q = Number(b[k])
      if (!Number.isInteger(q) || q < 1 || q > 1440) return fail(400, 'Minutes must be between 1 and 1440.')
      out[k] = q
    } else {
      if (b[k] !== null && typeof b[k] !== 'string') return fail(400, `${k} must be text.`)
      out[k] = (b[k] ?? '').trim()
    }
  }
  if (out.postingDate !== undefined && !isYmd(out.postingDate)) return fail(400, 'Date must be YYYY-MM-DD.')
  return out
}

async function toColumns(f: Record<string, any>): Promise<Record<string, any>> {
  const row: Record<string, any> = {}
  if (f.matterNumber !== undefined) row.matter_id = (await matterByNumber(f.matterNumber)).id
  if (f.postingDate !== undefined) row.work_date = f.postingDate
  if (f.quantity !== undefined) row.minutes = f.quantity
  if (f.description !== undefined) row.narration = f.description
  if (f.workTypeCode !== undefined) {
    row.work_type = f.workTypeCode || null
    const c = await chargeable(row.work_type)
    if (c !== undefined) row.billable = c
  }
  return row
}

async function timeCreate(c: Ctx) {
  const w = await whoami()
  const row = await toColumns(checkFields(c.body, true))
  const ins = must(await supabase.from('time_entries').insert({ ...row, staff_id: w.staff.id }).select(TIME_SELECT).single()) as TimeRow
  return cxTime(ins)
}

/** Your own draft, or a refusal in CadenaX's words. */
async function ownDraft(id: string, verb: string): Promise<TimeRow> {
  const w = await whoami()
  const e = await getEntry(id)
  if (e.staff_id !== w.staff.id) return fail(400, 'Refused: You can only ' + verb + ' your own time entries.')
  if (e.status !== 'draft') return fail(400, `Refused: Entry is ${decodeStatus(cxTime(e).status)}; only Draft entries can be ${({ edit: 'edited', post: 'posted', delete: 'deleted' } as Record<string, string>)[verb] ?? verb}.`)
  return e
}

async function timePatch(c: Ctx) {
  const f = checkFields(c.body, false)
  if (!Object.keys(f).length) return fail(400, 'Nothing to change.')
  await ownDraft(c.params.id, 'edit')
  const row = await toColumns(f)
  const up = must(await supabase.from('time_entries').update(row).eq('id', c.params.id).eq('status', 'draft').select(TIME_SELECT).maybeSingle()) as TimeRow | null
  if (!up) return fail(409, 'That entry changed before it could be saved. Refresh.')
  return cxTime(up)
}

async function timePost(c: Ctx) {
  await ownDraft(c.params.id, 'post')
  const up = must(await supabase.from('time_entries').update({ status: 'posted' }).eq('id', c.params.id).eq('status', 'draft').select(TIME_SELECT).maybeSingle()) as TimeRow | null
  if (!up) return cxTime(await getEntry(c.params.id))
  return cxTime(up)
}

async function timeDelete(c: Ctx) {
  await ownDraft(c.params.id, 'delete')
  must(await supabase.from('time_entries').delete().eq('id', c.params.id).eq('status', 'draft'))
  const key = await localKey('blocks')
  writeLocal(key, readLocal<Block[]>(key, []).filter((b) => b.entryId !== c.params.id))
  return { ok: true }
}

/** Move: all or nothing in move_time_entries(); CadenaX gets one result per id. */
async function timeMove(c: Ctx) {
  const to = String(c.body?.toMatter ?? '').trim()
  if (!to) return fail(400, 'Which matter should they move to?')
  const ids: string[] = Array.isArray(c.body?.ids) ? c.body.ids.filter((x: unknown) => typeof x === 'string' && x) : []
  if (!ids.length || ids.length > 200) return fail(400, 'Choose between 1 and 200 time entries to move.')
  const target = await matterByNumber(to).catch(() => fail(400, `Matter '${to}' not found.`))
  const before = must(await supabase.from('time_entries').select(TIME_SELECT).in('id', ids)) as TimeRow[]
  const byId = new Map(before.map((e) => [e.id, e]))
  const r = await supabase.rpc('move_time_entries', { p_ids: ids, p_matter_id: target.id })
  const results = ids.map((id) => {
    const e = byId.get(id)
    const st = e ? decodeStatus(cxTime(e).status) : null
    return r.error
      ? { id, moved: false, ok: false, message: r.error.message, from: e?.matters?.number, fromStatus: st ?? undefined, status: st }
      : { id, moved: true, ok: true, message: `Moved to ${target.number}.`, from: e?.matters?.number, fromStatus: st ?? undefined, status: st }
  })
  return { to: target.number, results }
}

async function timeRevert(c: Ctx) {
  const e = await getEntry(c.params.id)
  if (e.status === 'draft') return fail(400, 'This entry is already a draft.')
  must(await supabase.rpc('revert_time_to_draft', { p_ids: [c.params.id] }))
  return cxTime(await getEntry(c.params.id))
}

async function timeList(c: Ctx) {
  const w = await whoami()
  const days = Math.min(366, Math.max(1, parseInt(c.q('days'), 10) || 14))
  const from = new Date(); from.setDate(from.getDate() - (days - 1))
  const rows = must(await supabase.from('time_entries').select(TIME_SELECT).eq('staff_id', w.staff.id)
    .gte('work_date', today(from)).lte('work_date', today())
    .order('work_date', { ascending: false }).order('created_at', { ascending: false })) as TimeRow[]
  return rows.map(cxTime)
}

async function othersTime(c: Ctx) {
  const date = c.q('date')
  if (!isYmd(date)) return fail(400, 'Bad date.')
  const w = await whoami()
  const rows = must(await supabase.from('time_entries').select(TIME_SELECT).eq('work_date', date).neq('staff_id', w.staff.id)
    .order('created_at')) as TimeRow[]
  return {
    date,
    entries: rows.filter((e) => e.minutes > 0).map((e) => ({
      id: e.id,
      person: e.staff?.display_name || e.staff?.initials || '',
      matterNumber: e.matters?.number ?? '',
      matterLabel: e.matters ? `${e.matters.title} — ${e.matters.clients?.name ?? ''}` : null,
      workTypeCode: e.work_type ?? '',
      mins: e.minutes,
      description: e.narration,
      status: decodeStatus(cxTime(e).status),
    })),
  }
}

// ---------------------------------------------------------------- week and blocks
async function week(c: Ctx) {
  const from = c.q('from'), to = c.q('to')
  if (!isYmd(from) || !isYmd(to)) return fail(400, 'Bad date.')
  const w = await whoami()
  const rows = must(await supabase.from('time_entries').select(TIME_SELECT).eq('staff_id', w.staff.id)
    .gte('work_date', from).lte('work_date', to)
    .order('work_date', { ascending: false }).order('created_at', { ascending: false })) as TimeRow[]
  const key = await localKey('blocks')
  const all = readLocal<Block[]>(key, [])
  const { keep, drop } = weekBlocks(all, new Set(rows.map((r) => r.id)), from, to)
  if (drop.length) writeLocal(key, all.filter((b) => !drop.includes(b)))
  return { entries: rows.map(cxTime), blocks: keep }
}

const newLid = () => {
  const a = new Uint8Array(9); crypto.getRandomValues(a)
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_')
}

async function blockSave(c: Ctx) {
  const b = cleanBlock(c.body, newLid)
  if (typeof b === 'string') return fail(400, b)
  const key = await localKey('blocks')
  const all = readLocal<Block[]>(key, [])
  const i = all.findIndex((x) => x.lid === b.lid)
  if (i >= 0) all[i] = b; else all.push(b)
  writeLocal(key, all)
  return b
}

async function blockDelete(c: Ctx) {
  const key = await localKey('blocks')
  const all = readLocal<Block[]>(key, [])
  const b = all.find((x) => x.lid === c.params.lid)
  if (b?.entryId) return fail(400, "Refused: This block is a time entry. Entries can't be deleted from here.")
  writeLocal(key, all.filter((x) => x.lid !== c.params.lid))
  return { ok: true }
}

// ---------------------------------------------------------------- matters and favourites
async function matterSearch(c: Ctx) {
  await whoami()
  return searchMatters(await allMatters(), c.q('q'))
}

async function matterTime(c: Ctx) {
  const n = c.q('number').trim()
  if (!n) return fail(400, 'Which matter?')
  const w = await whoami()
  const m = await matterByNumber(n)
  const rows = must(await supabase.from('time_entries').select(TIME_SELECT).eq('matter_id', m.id)
    .order('work_date', { ascending: false }).order('created_at', { ascending: false })) as TimeRow[]
  const actor = { staffId: w.staff.id, othersTime: w.perms.others_time, billPrepare: canBill(w.perms, 'prepare') }
  return {
    matter: cxMatter(m),
    entries: rows.map((r) => cxMatterTime(r, actor)),
    admin: w.perms.others_time,
    ownOnly: false,
    fetchedAt: Math.floor(Date.now() / 1000),
  }
}

async function favList(): Promise<any[]> {
  const nums = readLocal<string[]>(await localKey('favourites'), [])
  const all = await allMatters()
  return nums.map((n) => { const m = all.find((x) => x.number === n); return m ? cxMatter(m) : { number: n, description: '(not found)' } })
}
async function favAdd(c: Ctx) {
  const n = String(c.body?.number ?? '').trim()
  const m = await matterByNumber(n).catch(() => fail(400, `Matter '${n}' not found.`))
  const key = await localKey('favourites')
  const nums = readLocal<string[]>(key, [])
  if (!nums.includes(m.number)) writeLocal(key, [m.number, ...nums])
  return favList()
}
async function favRemove(c: Ctx) {
  const key = await localKey('favourites')
  writeLocal(key, readLocal<string[]>(key, []).filter((n) => n !== c.params.n))
  return favList()
}

// ---------------------------------------------------------------- timer (our timers table; the work type is kept in this browser)
async function timerState() {
  const w = await whoami()
  const t = must(await supabase.from('timers').select('*').eq('staff_id', w.staff.id).maybeSingle()) as any
  const mat = t?.matter_id ? await matterById(t.matter_id) : undefined
  const wt = readLocal<string | null>(await localKey('timerWorkType'), null)
  return { w, t, status: cxTimer(t, mat?.number ?? null, t ? wt : null) }
}

async function timerGet() {
  const { data } = await supabase.auth.getSession()
  if (!data.session) return cxTimer(null, null, null)
  return (await timerState()).status
}

async function timerStart(c: Ctx) {
  const cur = await timerState()
  let saved: any = null
  if (cur.t) {
    if (c.body?.switch !== true) return fail(409, 'A timer is already running. Stop it first, or switch to the new matter.')
    saved = (await stopAndSave({}, cur)).saved
  }
  const mn = typeof c.body?.matterNumber === 'string' && c.body.matterNumber.trim() ? c.body.matterNumber.trim() : null
  const matter = mn ? await matterByNumber(mn) : null
  must(await supabase.from('timers').upsert({
    staff_id: cur.w.staff.id, matter_id: matter?.id ?? null, narration: typeof c.body?.description === 'string' ? c.body.description : '',
    started_at: new Date().toISOString(), elapsed_seconds: 0, updated_at: new Date().toISOString(),
  }))
  writeLocal(await localKey('timerWorkType'), typeof c.body?.workTypeCode === 'string' ? c.body.workTypeCode : null)
  return { ...(await timerState()).status, saved }
}

async function timerPause(pause: boolean) {
  const cur = await timerState()
  if (!cur.t) return fail(400, 'No timer is running.')
  if (pause && cur.status.running) {
    must(await supabase.from('timers').update({ started_at: null, elapsed_seconds: cur.status.elapsed, updated_at: new Date().toISOString() }).eq('staff_id', cur.w.staff.id))
  } else if (!pause && !cur.status.running) {
    must(await supabase.from('timers').update({ started_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('staff_id', cur.w.staff.id))
  }
  return (await timerState()).status
}

async function timerPatch(c: Ctx) {
  const cur = await timerState()
  if (!cur.t) return fail(400, 'No timer is running.')
  const row: Record<string, any> = {}
  for (const k of ['matterNumber', 'description', 'workTypeCode']) if (c.body?.[k] !== undefined && c.body[k] !== null && typeof c.body[k] !== 'string') return fail(400, `${k} must be text.`)
  if (c.body?.matterNumber !== undefined) row.matter_id = c.body.matterNumber ? (await matterByNumber(c.body.matterNumber)).id : null
  if (c.body?.description !== undefined) row.narration = c.body.description ?? ''
  if (c.body?.workTypeCode !== undefined) writeLocal(await localKey('timerWorkType'), c.body.workTypeCode)
  if (Object.keys(row).length) must(await supabase.from('timers').update({ ...row, updated_at: new Date().toISOString() }).eq('staff_id', cur.w.staff.id))
  return (await timerState()).status
}

/** Stop: the timer is cleared, then a draft entry is made when it has a matter and a narrative; a block always records it. */
async function stopAndSave(body: any, cur: Awaited<ReturnType<typeof timerState>>) {
  const st = cur.status
  const del = must(await supabase.from('timers').delete().eq('staff_id', cur.w.staff.id).select('staff_id')) as any[]
  if (!del.length) return fail(400, 'No timer is running.')
  if (body?.discard) return { discarded: true, elapsed: st.elapsed }
  const mins = billedMins(st.elapsed)
  const startedAt = new Date((st.now - st.elapsed) * 1000)
  const date = today(startedAt)
  const start = Math.min(1440 - mins, Math.floor((startedAt.getHours() * 60 + startedAt.getMinutes()) / 5) * 5)
  const matterNumber = (body?.matterNumber ?? st.matterNumber ?? '') as string
  const description = (body?.description ?? st.description ?? '') as string
  const workTypeCode = (body?.workTypeCode ?? st.workTypeCode ?? '') as string
  let entry: any = null
  if (matterNumber && description.trim() && !body?.asBlock) {
    try {
      entry = await timeCreate({ body: { matterNumber, postingDate: date, workTypeCode, quantity: mins, description } } as Ctx)
    } catch (e) {
      // as CadenaX: the timer comes back if the entry could not be made
      must(await supabase.from('timers').upsert({ staff_id: cur.w.staff.id, matter_id: cur.t.matter_id, narration: cur.t.narration, started_at: null, elapsed_seconds: st.elapsed }))
      throw e
    }
  }
  const block: Block = { lid: newLid(), date, start, mins, matterNumber, workTypeCode, description, entryId: entry?.id ?? '', environment: 'Production' }
  const key = await localKey('blocks')
  writeLocal(key, [...readLocal<Block[]>(key, []), block])
  return { saved: { entry, block, mins, elapsed: st.elapsed, draft: !!entry } }
}

async function timerStop(c: Ctx) {
  const cur = await timerState()
  if (!cur.t) return fail(400, 'No timer is running.')
  return stopAndSave(c.body, cur)
}

// ---------------------------------------------------------------- setup (the desktop's first-run wizard)
async function setup() {
  const w = await whoami()
  return {
    done: readLocal<boolean>(await localKey('setupDone'), true),
    me: { name: w.staff.display_name, userId: w.staff.email, resourceNumber: w.staff.initials, legacyUserId: null },
    folders: null,
    graphConnected: false,
    trackingPaused: true,
    startup: false,
  }
}
async function setupSet(c: Ctx) {
  if (typeof c.body?.done === 'boolean') writeLocal(await localKey('setupDone'), c.body.done)
  return setup()
}

export function timeRoutes(r: Router): void {
  r.on('GET', 'me', me)
    .on('GET', 'perms', perms)
    .on('GET', 'worktypes', worktypes)
    .on('GET', 'time', timeList)
    .on('POST', 'time', timeCreate)
    .on('POST', 'time/move', timeMove)
    .on('GET', 'time/others', othersTime)
    .on('PATCH', 'time/:id', timePatch)
    .on('POST', 'time/:id/post', timePost)
    .on('POST', 'time/:id/revert', timeRevert)
    .on('DELETE', 'time/:id', timeDelete)
    .on('GET', 'week', week)
    .on('POST', 'blocks', blockSave)
    .on('DELETE', 'blocks/:lid', blockDelete)
    .on('GET', 'matters', matterSearch)
    .on('GET', 'matter/time', matterTime)
    .on('GET', 'favourites', favList)
    .on('POST', 'favourites', favAdd)
    .on('DELETE', 'favourites/:n', favRemove)
    .on('GET', 'timer', timerGet)
    .on('PATCH', 'timer', timerPatch)
    .on('POST', 'timer/start', timerStart)
    .on('POST', 'timer/pause', () => timerPause(true))
    .on('POST', 'timer/resume', () => timerPause(false))
    .on('POST', 'timer/stop', timerStop)
    .on('GET', 'setup', setup)
    .on('POST', 'setup', setupSet)
}

export { allStaff }
