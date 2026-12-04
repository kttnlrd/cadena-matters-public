/* eslint-disable @typescript-eslint/no-explicit-any */
// Firm and fee-earner hours (stats, daily) from our time_entries, and the team data (leave, billing targets) from
// staff_leave and staff.billing_target_annual.
import { fail, must, num, round2, type Ctx, type Router } from './core'
import { allMatters, allStaff, supabase, today, whoami } from './session'

const now = () => Math.floor(Date.now() / 1000)
const ymd = (d: Date) => today(d)
const addDays = (s: string, n: number) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d) }
export const isWeekday = (s: string) => { const g = new Date(s + 'T00:00:00').getDay(); return g >= 1 && g <= 5 }
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}
/** Australian financial year ending 30 June: Dec 2026 is FY 2027. */
export const fyOf = (d = new Date()) => (d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear())

interface Period { from: string; to: string; month: string; wholeMonth: boolean }
export function period(q: (k: string) => string): Period {
  const from = q('from'), to = q('to')
  if (from || to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) fail(400, 'Bad date.')
    if (to < from) fail(400, 'The period ends before it starts.')
    if (datesBetween(from, to).length > 366) fail(400, 'A period can be up to a year long.')
    const last = ymd(new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0))
    return { from, to, month: from.slice(0, 7), wholeMonth: from.endsWith('-01') && to === last }
  }
  const month = q('month') || today().slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(month) || Number(month.slice(0, 4)) < 2000) fail(400, 'Bad month.')
  const [y, m] = month.split('-').map(Number)
  return { from: `${month}-01`, to: ymd(new Date(y, m, 0)), month, wholeMonth: true }
}

/** Which staff a request may see: yourself always; anyone else needs finance or others' time. */
async function earnerFor(c: Ctx): Promise<{ me: any; earner: any | null }> {
  const w = await whoami()
  const e = c.q('earner')
  const staff = await allStaff()
  if (!e) {
    if (!w.perms.finance && !w.perms.others_time) fail(403, "Other people's time is switched off for you in CadenaX permissions. Ask an administrator if you need it.")
    return { me: w.staff, earner: null }
  }
  const s = staff.find((x) => x.initials.toLowerCase() === e.toLowerCase())
  if (!s) fail(404, `No fee earner ${e}.`)
  if (s!.id !== w.staff.id && !w.perms.finance && !w.perms.others_time) fail(403, "Other people's time is switched off for you in CadenaX permissions. Ask an administrator if you need it.")
  return { me: w.staff, earner: s }
}

async function leaveMap(from: string, to: string) {
  const rows = must(await supabase.from('staff_leave').select('*').lte('starts_on', to).gte('ends_on', from)) as any[]
  const staff = await allStaff()
  const leave: Record<string, Record<string, number>> = {}
  for (const r of rows) {
    const who = staff.find((s) => s.id === r.staff_id)?.initials
    if (!who) continue
    for (const d of datesBetween(r.starts_on < from ? from : r.starts_on, r.ends_on > to ? to : r.ends_on)) (leave[who] ??= {})[d] = 1
  }
  return leave
}

async function entries(p: Period, staffId: string | null) {
  let q = supabase.from('time_entries').select('id, matter_id, staff_id, work_date, minutes, amount, billable, status, work_type, narration')
    .gte('work_date', p.from).lte('work_date', p.to)
  if (staffId) q = q.eq('staff_id', staffId)
  const out: any[] = []
  for (let i = 0; ; i += 1000) {
    const rows = must(await q.order('work_date').order('id').range(i, i + 999)) as any[]
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

async function chargeableCodes(): Promise<Set<string>> {
  const rows = must(await supabase.from('work_types').select('code, chargeable')) as any[]
  return new Set(rows.filter((r) => !r.chargeable).map((r) => r.code))
}

// ---------------------------------------------------------------- GET stats
async function stats(c: Ctx) {
  if (c.q('cached') === '1') return { cached: false }
  const p = period(c.q)
  const { earner } = await earnerFor(c)
  const t = today()
  const [rows, staff, matters, nonCh, leave] = await Promise.all([entries(p, earner?.id ?? null), allStaff(), allMatters(), chargeableCodes(), leaveMap(p.from, p.to)])
  const forceBill = new Set(c.q('bill').split(',').filter(Boolean)), forceNon = new Set(c.q('nonbill').split(',').filter(Boolean))
  const mOf = (id: string) => matters.find((m) => m.id === id)
  const sOf = (id: string) => staff.find((s) => s.id === id)
  const billable = (r: any) => {
    const n = mOf(r.matter_id)?.number ?? ''
    if (forceNon.has(n)) return false
    if (forceBill.has(n)) return true
    return r.billable && !(r.work_type && nonCh.has(r.work_type))
  }
  const st = (r: any) => (r.status === 'draft' ? 'draft' : 'posted')
  const sum = (list: any[]) => {
    const b = list.filter(billable)
    const wip = round2(b.reduce((s, r) => s + num(r.amount), 0))
    const posted = round2(b.filter((r) => st(r) === 'posted').reduce((s, r) => s + num(r.amount), 0))
    return { wip, posted, pending: round2(wip - posted), hours: round2(b.reduce((s, r) => s + r.minutes, 0) / 60), allHours: round2(list.reduce((s, r) => s + r.minutes, 0) / 60) }
  }
  const days = datesBetween(p.from, p.to)
  const elapsedDays = days.filter((d) => d <= t && isWeekday(d))
  const remainingDays = days.filter((d) => d > t && isWeekday(d))
  const current = p.from <= t && t <= p.to
  const who = earner ? [earner] : staff.filter((s: any) => rows.some((r) => r.staff_id === s.id))
  const avail = (ini: string, list: string[]) => list.filter((d) => !(leave[ini] ?? {})[d]).length
  const zero = (ids: string[], ini: string | null) => {
    const counted = elapsedDays.filter((d) => !ini || !(leave[ini] ?? {})[d])
    const z = counted.filter((d) => !rows.some((r) => r.work_date === d && ids.includes(r.staff_id)))
    return { zeroDaysCounted: counted.length, zeroDays: z.length, zeroDates: z }
  }
  const project = (s: { wip: number; posted: number; pending: number }, elapsed: number, remaining: number) => {
    if (!current || !elapsed) return { projected: null, projectedPosted: null, projectedPending: null }
    return { projected: round2(s.wip + s.wip / elapsed * remaining), projectedPosted: round2(s.posted + s.posted / elapsed * remaining), projectedPending: round2(s.pending + s.pending / elapsed * remaining) }
  }
  const total = sum(rows)
  const byEarner = who.map((s: any) => {
    const mine = rows.filter((r) => r.staff_id === s.id), x = sum(mine)
    return { name: s.display_name, number: s.initials, ...x, availDays: avail(s.initials, days.filter(isWeekday)),
      ...project(x, avail(s.initials, elapsedDays), avail(s.initials, remainingDays)), ...zero([s.id], s.initials) }
  })
  const fileIds = [...new Set(rows.map((r) => r.matter_id))]
  const files = fileIds.map((id) => {
    const m = mOf(id), mine = rows.filter((r) => r.matter_id === id), x = sum(mine)
    const by: Record<string, number> = {}
    for (const r of mine) { const n = sOf(r.staff_id)?.display_name ?? ''; by[n] = round2((by[n] ?? 0) + r.minutes / 60) }
    return { matterNumber: m?.number ?? '', description: m?.title ?? '', customerName: m?.clients?.name ?? '', ...x,
      billable: mine.some(billable), by, ...project(x, elapsedDays.length, remainingDays.length) }
  }).sort((a, b) => b.wip - a.wip || b.allHours - a.allHours)
  const daily = days.map((d) => {
    const x = sum(rows.filter((r) => r.work_date === d))
    return { date: d, workday: isWeekday(d), holiday: null, weight: isWeekday(d) ? 1 : 0, posted: x.posted, pending: x.pending }
  })
  const pj = project(total, elapsedDays.length, remainingDays.length)
  const tm = fileIds.map((id) => { const m = mOf(id); return { number: m?.number ?? '', description: m?.title ?? '', customerName: m?.clients?.name ?? '' } })
  const te = [...new Set(rows.map((r) => r.staff_id))].map((id) => ({ number: sOf(id)?.initials ?? '', name: sOf(id)?.display_name ?? '' }))
  const teIds = [...new Set(rows.map((r) => r.staff_id))]
  return {
    month: p.month, from: p.from, to: p.to, wholeMonth: p.wholeMonth, today: t, current,
    ...total, draft: round2(rows.filter((r) => billable(r) && r.status === 'draft').reduce((s, r) => s + num(r.amount), 0)),
    ...pj,
    ...zero(earner ? [earner.id] : staff.map((s) => s.id), earner?.initials ?? null),
    workdaysElapsed: elapsedDays.length, workdaysRemaining: remainingDays.length,
    availDays: earner ? avail(earner.initials, days.filter(isWeekday)) : days.filter(isWeekday).length,
    byEarner, files, daily,
    projections: pj.projected === null ? null : [{ key: 'mean', label: 'Mean day', perDay: round2(total.wip / elapsedDays.length), projected: pj.projected }],
    projectedMin: pj.projected, projectedMax: pj.projected,
    earner: earner?.initials ?? null, earnerName: earner?.display_name ?? null,
    earners: staff.filter((s: any) => s.active !== false).map((s) => ({ number: s.initials, name: s.display_name })).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    time: {
      matters: tm, earners: te,
      rows: rows.map((r) => ({ d: r.work_date, m: fileIds.indexOf(r.matter_id), e: teIds.indexOf(r.staff_id), s: st(r), h: round2(r.minutes / 60), a: num(r.amount), w: r.work_type ?? '', b: billable(r) ? 1 : 0,
        ...(earner ? { n: String(r.narration ?? '').slice(0, 160) } : {}) })),
    },
    fetchedAt: now(),
    team: { shared: true, holidays: {}, builtin: {}, leave, days: {} },
  }
}

// ---------------------------------------------------------------- GET daily
async function daily(c: Ctx) {
  if (c.q('cached') === '1') return { cached: false }
  const p = period((k) => (k === 'month' ? c.q('month') : ''))
  const { earner } = await earnerFor(c)
  const [rows, nonCh, staff] = await Promise.all([entries(p, earner?.id ?? null), chargeableCodes(), allStaff()])
  const ch = (r: any) => r.billable && !(r.work_type && nonCh.has(r.work_type))
  const days = datesBetween(p.from, p.to).map((d) => {
    const list = rows.filter((r) => r.work_date === d)
    return { date: d, weekday: isWeekday(d), holiday: null, weight: isWeekday(d) ? 1 : 0,
      hours: round2(list.filter(ch).reduce((s, r) => s + r.minutes, 0) / 60), allHours: round2(list.reduce((s, r) => s + r.minutes, 0) / 60),
      amount: round2(list.filter(ch).reduce((s, r) => s + num(r.amount), 0)) }
  })
  return {
    month: p.month, from: p.from, to: p.to, earner: earner?.initials ?? null, days,
    hours: round2(days.reduce((s, d) => s + d.hours, 0)), allHours: round2(days.reduce((s, d) => s + d.allHours, 0)),
    amount: round2(days.reduce((s, d) => s + d.amount, 0)), workdays: days.reduce((s, d) => s + d.weight, 0),
    earners: staff.map((s) => ({ number: s.initials, name: s.display_name })), fetchedAt: now(),
  }
}

// ---------------------------------------------------------------- team data
async function team() {
  await whoami()
  const fy = fyOf()
  const staff = must(await supabase.from('staff').select('id, initials, billing_target_annual')) as any[]
  const leave = await leaveMap(`${fy - 2}-07-01`, `${fy + 1}-06-30`)
  const targets: Record<string, Record<string, number>> = {}
  for (const s of staff) if (s.billing_target_annual !== null) (targets[String(fy)] ??= {})[s.initials] = num(s.billing_target_annual)
  return { doc: { v: 1, leave, days: {}, holidays: {}, targets, periods: {}, billed: {} }, shared: true, fetchedAt: now(), url: '', found: false, fy }
}

/** Leave (whole days) and this year's billing targets change in our tables; the other team edits are not here yet. */
async function teamChange(c: Ctx) {
  const w = await whoami()
  const ops: any[] = Array.isArray(c.body?.ops) ? c.body.ops : []
  if (!ops.length || ops.length > 500) fail(400, 'Refused: Nothing to change.')
  const staff = await allStaff()
  const sOf = (who: string) => staff.find((s) => s.initials === who) ?? fail(400, 'Bad financial year or person.')
  for (const op of ops) {
    if (op.op === 'leave') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(op.date))) fail(400, 'Bad date.')
      if (op.value === 0.5) fail(501, 'Not available in the web version yet: half-day leave')
      const s = sOf(op.who)
      if (op.value === 1) must(await supabase.from('staff_leave').insert({ staff_id: s.id, starts_on: op.date, ends_on: op.date, kind: 'annual' }))
      else if (op.value === 0) must(await supabase.from('staff_leave').delete().eq('staff_id', s.id).eq('starts_on', op.date).eq('ends_on', op.date))
      else fail(400, 'Leave is a whole day, half a day or none.')
    } else if (op.op === 'target' && op.who !== 'firm' && String(op.fy) === String(fyOf())) {
      const v = op.value === null ? null : Number(op.value)
      if (v !== null && !(v >= 0 && v <= 1e12)) fail(400, "That isn't an amount.")
      const up = must(await supabase.from('staff').update({ billing_target_annual: v === null ? null : round2(v) }).eq('id', sOf(op.who).id).select('id')) as any[]
      if (!up.length) fail(403, 'Changing billing targets needs the setup permission.')
    } else fail(501, `Not available in the web version yet: team change "${op.op}"${op.who === 'firm' ? ' for the firm' : ''}`)
  }
  void w
  return team()
}

export function statsRoutes(r: Router): void {
  r.on('GET', 'stats', stats)
    .on('GET', 'daily', daily)
    .on('GET', 'team', team)
    .on('POST', 'team', teamChange)
}
