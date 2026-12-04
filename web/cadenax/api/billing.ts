/* eslint-disable @typescript-eslint/no-explicit-any */
// A matter's bill: WIP lines, write-downs and write-ups (adjust_wip), draft invoices (create_draft_invoice, post_invoice),
// billing notes (matter_tasks), "Why didn't this bill?" (why_not_billed) and Settings > Billing.
import { whyText, type WhyRow } from '../../src/lib/billing'
import { fail, must, num, round2, type Ctx, type Router } from './core'
import { openTab } from './folders'
import { allStaff, canBill, localKey, matterByNumber, readLocal, supabase, whoami, writeLocal } from './session'
import {
  cxDraft, cxEstimate, cxFixed, cxNote, cxUndo, cxWipLine, shortId, type InvoiceRow, type LineRow, type WipRow,
} from './billshapes'
import { cxMatter, ENVIRONMENT } from './shapes'

const OFF = 'Refused: Billing changes are switched off. Turn on "Allow billing changes" in Settings > Billing.'
const NO = (what: string) => `${what} is switched off for you in CadenaX permissions. Ask an administrator if you need it.`
const WHAT: Record<string, [string, string]> = {
  view: ['Billing', 'read'], diagnose: ['Billing', 'read'], note: ['Billing notes', 'prepare'], narrative: ['Editing WIP narratives', 'prepare'],
  writeDown: ['Writing time down or up', 'prepare'], createDraft: ['Creating draft invoices', 'prepare'], editDraft: ['Changing draft invoices', 'prepare'],
  postDraft: ['Posting invoices', 'post'],
}
const SWITCHED = new Set(['narrative', 'writeDown', 'createDraft', 'editDraft', 'postDraft'])

async function writesOn(): Promise<boolean> { return readLocal<boolean>(await localKey('billingWrites'), true) }
async function reasonText(): Promise<string> { return readLocal<string>(await localKey('writeDownReason'), '') || 'Billing adjustment' }

/** The permission (and, for changes, the "Allow billing changes" switch) for one billing operation. */
async function gate(op: keyof typeof WHAT) {
  const w = await whoami()
  const [what, level] = WHAT[op]
  if (!canBill(w.perms, level)) fail(403, NO(what))
  if (SWITCHED.has(op) && !(await writesOn())) fail(400, OFF)
  return w
}

const matterArg = (c: Ctx) => {
  const n = String(c.body?.number ?? c.q('number') ?? '').trim()
  if (!n || n.length > 20) fail(400, 'Which matter?')
  return matterByNumber(n)
}

const WIP_SELECT = 'kind, id, matter_id, staff_id, item_date, minutes, description, rate, recorded, adjustment, net, status, invoice_id, work_type, billable'

async function wipRows(matterId: string): Promise<WipRow[]> {
  return must(await supabase.from('wip_items').select(WIP_SELECT).eq('matter_id', matterId)
    .order('item_date').order('id')) as WipRow[]
}

async function drafts(matterId: string, customerName: string) {
  const inv = must(await supabase.from('invoices').select('*').eq('matter_id', matterId).eq('status', 'draft').order('created_at')) as InvoiceRow[]
  if (!inv.length) return []
  const lines = must(await supabase.from('invoice_lines').select('*').in('invoice_id', inv.map((i) => i.id)).order('sort')) as LineRow[]
  return inv.map((i) => cxDraft(i, lines.filter((l) => l.invoice_id === i.id), customerName))
}

// ---------------------------------------------------------------- GET billing/matter
async function billingMatter(c: Ctx) {
  const w = await gate('view')
  const m = await matterArg(c)
  const unavailable: string[] = []
  const soft = async <T>(label: string, f: () => Promise<T>, empty: T): Promise<T> => {
    try { return await f() } catch (e: any) { if (e?.status === 403 || e?.status === 401) { unavailable.push(label); return empty } throw e }
  }
  const [wip, staff, trust, invs, tasks, adj] = await Promise.all([
    soft('WIP', () => wipRows(m.id), [] as WipRow[]),
    allStaff(),
    soft('trust', async () => must(await supabase.from('trust_matter_balances').select('balance').eq('matter_id', m.id)) as any[], null),
    soft('draft invoices', async () => must(await supabase.from('invoices').select('id, status, fees_ex_gst, disb_ex_gst').eq('matter_id', m.id).in('status', ['draft', 'posted'])) as any[], [] as any[]),
    soft('notes', async () => must(await supabase.from('matter_tasks').select('*').eq('matter_id', m.id).eq('kind', 'billing_note').order('created_at')) as any[], [] as any[]),
    soft('WIP', () => lastBatch(m.id), null),
  ])
  const fixedBasis = m.billing_basis === 'fixed'
  const lines = wip.filter((r) => r.status === 'posted' && r.billable && (r.invoice_id === null || invs.some((i) => i.id === r.invoice_id && i.status === 'draft')))
    .map((r) => cxWipLine(r, staff, fixedBasis))
  const dr = await soft('draft invoices', () => drafts(m.id, m.clients?.name ?? ''), [] as any[])
  const can = Object.fromEntries(Object.entries(WHAT).map(([k, [, lvl]]) => [k, canBill(w.perms, lvl)]))
  can.narrative = false // our posted time's narrative can't change (time_entry_guard); see PATCHES.md
  const draftEx = round2(invs.filter((i) => i.status === 'draft').reduce((s, i) => s + num(i.fees_ex_gst) + num(i.disb_ex_gst), 0))
  const invoicedEx = round2(invs.filter((i) => i.status === 'posted').reduce((s, i) => s + num(i.fees_ex_gst) + num(i.disb_ex_gst), 0))
  const openWip = round2(wip.filter((r) => r.status === 'posted' && r.billable && !r.invoice_id).reduce((s, r) => s + num(r.net), 0))
  return {
    matter: cxMatter(m),
    environment: ENVIRONMENT,
    writesOn: await writesOn(),
    can,
    trust: trust === null ? null : { posting: round2(trust.reduce((s, r) => s + num(r.balance), 0)), clearing: null },
    estimate: cxEstimate(m.estimate_amount, openWip, draftEx, invoicedEx),
    arrangements: [],
    fixed: fixedBasis ? [await fixedArrangement(m, wip, staff)] : [],
    lines: lines.filter((l) => !l.underFixed),
    fixedLines: lines.filter((l) => l.underFixed),
    notes: tasks.map(cxNote),
    drafts: dr,
    undo: adj,
    unavailable: [...new Set(unavailable)],
    fetchedAt: Math.floor(Date.now() / 1000),
    reason: await reasonText(),
  }
}

async function fixedArrangement(m: any, wip: WipRow[], staff: any[]) {
  const fees = must(await supabase.from('invoice_lines').select('amount_ex_gst, kind, invoices!inner(status, matter_id)')
    .eq('invoices.matter_id', m.id).eq('kind', 'fixed_fee').in('invoices.status', ['draft', 'posted'])) as any[]
  const invoiced = fees.filter((f) => f.invoices?.status === 'posted').reduce((s, f) => s + num(f.amount_ex_gst), 0)
  const draft = fees.filter((f) => f.invoices?.status === 'draft').reduce((s, f) => s + num(f.amount_ex_gst), 0)
  return cxFixed(m, num(m.fee_amount), invoiced, draft, wip.filter((r) => r.kind === 'time' && r.status !== 'draft'), staff)
}

/** The matter's latest write-down / write-up batch that is not yet on an invoice (what Undo reverses). */
async function lastBatch(matterId: string) {
  const ids = (await wipRows(matterId)).filter((r) => r.status === 'posted' && !r.invoice_id)
  if (!ids.length) return null
  const t = ids.filter((r) => r.kind === 'time').map((r) => r.id), d = ids.filter((r) => r.kind === 'disbursement').map((r) => r.id)
  const rows: any[] = []
  for (const [col, list] of [['time_entry_id', t], ['disbursement_id', d]] as const) {
    for (let i = 0; i < list.length; i += 100) rows.push(...(must(await supabase.from('wip_adjustments').select('*').in(col, list.slice(i, i + 100))) as any[]))
  }
  if (!rows.length) return null
  rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  const batch = rows[0].batch_id
  return cxUndo(rows.filter((r) => r.batch_id === batch))
}

// ---------------------------------------------------------------- write-downs and write-ups
async function previewRows(c: Ctx) {
  const m = await matterArg(c)
  const target = Number(c.body?.target)
  if (!Number.isFinite(target)) fail(400, 'Enter the new total for the ticked lines.')
  const ids: string[] = Array.isArray(c.body?.ids) ? c.body.ids.map((x: unknown) => String(x).trim()) : []
  if (!ids.length || ids.length > 300) fail(400, 'Tick between 1 and 300 open lines.')
  if (new Set(ids.map((x) => x.toLowerCase())).size !== ids.length) fail(400, 'Refused: A line is ticked twice. Refresh and tick the lines again.')
  if (target < 0) fail(400, 'The target must be $0 or more.')
  const wip = await wipRows(m.id)
  const items = ids.map((id) => wip.find((r) => r.id === id) ?? fail(400, 'A ticked line is no longer on this matter. Refresh.'))
  const r = await supabase.rpc('adjust_wip', { p_kinds: items.map((i) => i.kind), p_ids: ids, p_target: target, p_reason: '', p_apply: false })
  const rows = must(r) as { item_kind: string; item_id: string; net_before: number; net_after: number }[]
  const staff = await allStaff()
  const before = round2(rows.reduce((s, x) => s + num(x.net_before), 0))
  return {
    m, items,
    out: {
      number: m.number, target: round2(target), before, change: round2(target - before),
      lines: ids.map((id) => {
        const x = rows.find((y) => y.item_id === id)!, it = items.find((i) => i.id === id)!
        return { id, entryNumber: shortId(id), resourceNumber: staff.find((s) => s.id === it.staff_id)?.initials ?? '', date: it.item_date,
          before: round2(num(x.net_before)), change: round2(num(x.net_after) - num(x.net_before)), after: round2(num(x.net_after)) }
      }),
    },
  }
}

async function preview(c: Ctx) {
  await gate('view')
  return (await previewRows(c)).out
}

async function adjust(c: Ctx) {
  await gate('writeDown')
  const { items, out } = await previewRows(c)
  const expect: { id: string; before: number }[] = Array.isArray(c.body?.expect) ? c.body.expect : []
  for (const l of out.lines) {
    const e = expect.find((x) => String(x.id).toLowerCase() === l.id.toLowerCase())
    if (!e || Math.round(num(e.before) * 100) !== Math.round(l.before * 100)) fail(409, 'The figures have changed since the preview. Preview again.')
  }
  if (out.change === 0) return { results: out.lines.map((l) => ({ id: l.id, entryNumber: l.entryNumber, ok: true, message: 'No change.' })), stopped: false }
  must(await supabase.rpc('adjust_wip', { p_kinds: items.map((i) => i.kind), p_ids: items.map((i) => i.id), p_target: out.target, p_reason: await reasonText(), p_apply: true }))
  const fmt = (v: number) => `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return {
    results: out.lines.map((l) => ({
      id: l.id, entryNumber: l.entryNumber, ok: true, undoable: l.change !== 0,
      message: l.change === 0 ? 'No change.' : `${l.change < 0 ? 'Written down' : 'Written up'} ${fmt(Math.abs(l.change))} (now ${fmt(l.after)} to invoice).`,
    })),
    stopped: false,
  }
}

async function undo(c: Ctx) {
  await gate('writeDown')
  const m = await matterArg(c)
  const u = await lastBatch(m.id)
  if (!u) fail(400, 'There is nothing to undo on this matter.')
  must(await supabase.rpc('undo_adjustment_batch', { p_batch: u!.batch }))
  return {
    results: u!.items.map((i) => ({ entryNumber: i.entryNumber, ok: true, message: `Reversed the ${i.kind === 'writeDown' ? 'write-down' : 'write-up'} of $${i.amount.toFixed(2)}.` })),
    stopped: false,
  }
}

// ---------------------------------------------------------------- draft invoices
async function draftInvoice(c: Ctx) {
  const from = String(c.body?.from ?? ''), to = String(c.body?.to ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) fail(400, 'Choose the dates the invoice covers (From no later than To).')
  await gate('createDraft')
  const m = await matterArg(c)
  const inv = must(await supabase.rpc('create_draft_invoice', { p_matter_id: m.id, p_from: from, p_to: to })) as InvoiceRow
  const lines = must(await supabase.from('invoice_lines').select('*').eq('invoice_id', inv.id).order('sort')) as LineRow[]
  return { draft: cxDraft(inv, lines, m.clients?.name ?? '') }
}

async function draftOf(c: Ctx): Promise<{ m: any; inv: InvoiceRow }> {
  const m = await matterArg(c)
  const inv = must(await supabase.from('invoices').select('*').eq('id', String(c.body?.draftId ?? '')).eq('matter_id', m.id).eq('status', 'draft').maybeSingle()) as InvoiceRow | null
  if (!inv) fail(404, "That draft invoice isn't on this matter any more. Refresh.")
  return { m, inv: inv! }
}

async function line(c: Ctx) {
  const text = String(c.body?.text ?? '').trim()
  if (!text || text.length > 100) fail(400, "A line's description is 1 to 100 characters.")
  await gate('editDraft')
  const { inv } = await draftOf(c)
  const up = must(await supabase.from('invoice_lines').update({ description: text }).eq('id', String(c.body?.lineId ?? '')).eq('invoice_id', inv.id).select('id')) as any[]
  if (!up.length) fail(404, "That line isn't on the draft any more. Refresh.")
  return { ok: true }
}

/** Paragraphs word-wrapped to lines of at most 100 characters (CadenaX's split_lines). */
export function splitLines(text: string): string[] {
  const out: string[] = []
  for (const para of text.split(/\r?\n/).map((p) => p.trim()).filter(Boolean)) {
    let cur = ''
    for (let word of para.split(/\s+/)) {
      while (word.length > 100) { if (cur) { out.push(cur); cur = '' } out.push(word.slice(0, 100)); word = word.slice(100) }
      if (!word) continue
      if (!cur) cur = word
      else if (cur.length + 1 + word.length <= 100) cur += ' ' + word
      else { out.push(cur); cur = word }
    }
    if (cur) out.push(cur)
  }
  return out
}

async function comment(c: Ctx) {
  const parts = splitLines(String(c.body?.text ?? ''))
  if (!parts.length || parts.length > 20) fail(400, 'Write the note (up to 20 lines of 100 characters).')
  await gate('editDraft')
  const { inv } = await draftOf(c)
  const last = must(await supabase.from('invoice_lines').select('sort').eq('invoice_id', inv.id).order('sort', { ascending: false }).limit(1)) as any[]
  const start = (last[0]?.sort ?? 0) + 1
  must(await supabase.from('invoice_lines').insert(parts.map((d, i) => ({ invoice_id: inv.id, kind: 'comment', description: d, sort: start + i, amount_ex_gst: 0 }))))
  return { lines: parts.length }
}

/** The draft opens on our own invoice page (printable) in a new tab, in place of MatterX's PDF. */
async function pdf(c: Ctx) {
  await gate('view')
  const { inv } = await draftOf(c)
  const url = `/m/billing/invoices/${inv.id}`
  openTab(url)
  return { path: url }
}

async function post(c: Ctx) {
  const date = String(c.body?.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, 'Choose the posting date.')
  await gate('postDraft')
  const { inv } = await draftOf(c)
  const firm = must(await supabase.from('firm_settings').select('default_due_days').eq('id', true).maybeSingle()) as any
  const r = must(await supabase.rpc('post_invoice', { p_id: inv.id, p_invoice_date: date, p_due_days: firm?.default_due_days ?? 14 })) as InvoiceRow
  return { postedInvoiceNumber: r.number, invoiceId: r.id, total: num(r.total) }
}

// ---------------------------------------------------------------- billing notes
async function addNote(c: Ctx) {
  const text = String(c.body?.text ?? '').replace(/\n/g, ' ').trim()
  if (!text || text.length > 500) fail(400, 'A billing note is 1 to 500 characters.')
  await gate('note')
  const m = await matterArg(c)
  const r = must(await supabase.from('matter_tasks').insert({ matter_id: m.id, kind: 'billing_note', description: text }).select('id').single()) as any
  return { id: r.id }
}

async function noteStatus(c: Ctx) {
  await gate('note')
  const m = await matterArg(c)
  const done = c.body?.done !== false
  const up = must(await supabase.from('matter_tasks').update({ status: done ? 'done' : 'open' })
    .eq('id', String(c.body?.id ?? '')).eq('matter_id', m.id).eq('kind', 'billing_note').select('id')) as any[]
  if (!up.length) fail(400, "Refused: That isn't a billing note on this matter.")
  return { ok: true }
}

// ---------------------------------------------------------------- "Why didn't this bill?"
async function diagnose(c: Ctx) {
  const entry = String(c.body?.entry ?? '').trim().toLowerCase()
  if (!entry) fail(400, 'Which WIP entry?')
  await gate('diagnose')
  const m = await matterArg(c)
  const wip = await wipRows(m.id)
  const item = wip.find((r) => r.id.toLowerCase().startsWith(entry))
  if (!item) fail(404, `WIP entry ${entry} not found on this matter.`)
  const why = (must(await supabase.rpc('why_not_billed', { p_matter_id: m.id, p_from: null, p_to: null })) as WhyRow[]).find((r) => r.id === item!.id)
  const it = item!
  const open = !why
  const inv = it.invoice_id ? must(await supabase.from('invoices').select('id, number, status').eq('id', it.invoice_id).maybeSingle()) as any : null
  const lines = it.invoice_id ? must(await supabase.from('invoice_lines').select('description, amount_ex_gst, sort').eq('invoice_id', it.invoice_id)
    .eq(it.kind === 'time' ? 'time_entry_id' : 'disbursement_id', it.id)) as any[] : []
  const invLines = lines.map((l) => ({ documentNo: inv?.number ?? 'Draft', lineNo: l.sort, description: l.description, lineAmount: num(l.amount_ex_gst) }))
  const adj = must(await supabase.from('wip_adjustments').select('*').eq(it.kind === 'time' ? 'time_entry_id' : 'disbursement_id', it.id).order('created_at')) as any[]
  return {
    wipEntryNo: shortId(it.id),
    verdict: open ? 'Open, unbilled WIP: it goes on the next draft invoice whose dates include it.' : whyText(why!),
    suggestedNextStep: open ? '' : why!.reason === 'draft' ? 'Post the time entry, then draft the invoice.'
      : why!.reason === 'non_billable' ? 'Mark it billable if it should be charged.' : '',
    remainingInPool: open ? num(it.net) : 0,
    poolState: open ? 'open' : why!.reason,
    wipEntry: {
      status: open ? 'Open' : whyText(why!), postingDate: it.item_date, description: it.description,
      originalAmount: num(it.recorded), amountToInvoice: open ? num(it.net) : 0,
      amountOnInvoice: inv?.status === 'draft' ? num(it.net) : 0, invoicedAmount: inv?.status === 'posted' ? num(it.net) : 0,
      creditedAmount: null, paidAmount: null,
    },
    ledgerEntries: adj.map((a) => ({ entryNo: shortId(a.id), postingDate: String(a.created_at).slice(0, 10), rowKind: num(a.amount) < 0 ? 'Write-down' : 'Write-up',
      documentNo: a.reason, originalAmount: null, amountToInvoice: num(a.amount), amountOnInvoice: null, invoicedAmount: null, userId: '' })),
    draftInvoiceLines: inv?.status === 'draft' ? invLines : [],
    postedInvoiceLines: inv?.status === 'posted' ? invLines : [],
  }
}

// ---------------------------------------------------------------- Settings > Billing (and the firm details for the invoice)
async function settings() {
  await whoami()
  const firm = must(await supabase.from('firm_settings').select('*').eq('id', true).maybeSingle())
  return {
    writesOn: await writesOn(), environment: ENVIRONMENT, envOverride: null, setting: ENVIRONMENT,
    reasonCode: await reasonText(), defaultReason: 'Billing adjustment', reasonCodes: [], environments: [ENVIRONMENT],
    firm,
  }
}
async function settingsSet(c: Ctx) {
  await whoami()
  if (typeof c.body?.writesOn === 'boolean') writeLocal(await localKey('billingWrites'), c.body.writesOn)
  if (typeof c.body?.reasonCode === 'string') {
    const t = c.body.reasonCode.trim()
    if (t.length > 100) fail(400, "That isn't a reason.")
    writeLocal(await localKey('writeDownReason'), t)
  }
  if (c.body?.environment !== undefined && c.body.environment !== ENVIRONMENT) fail(400, 'The web version has one database: there are no sandboxes to switch to.')
  if (c.body?.firm && typeof c.body.firm === 'object') {
    const up = must(await supabase.from('firm_settings').update(c.body.firm).eq('id', true).select('id')) as any[]
    if (!up.length) fail(403, 'You do not have permission to change the firm details.')
  }
  return { writesOn: await writesOn(), environment: ENVIRONMENT, envOverride: null, setting: ENVIRONMENT, reasonCode: await reasonText() }
}

export function billingRoutes(r: Router): void {
  r.on('GET', 'billing/matter', billingMatter)
    .on('POST', 'billing/preview', preview)
    .on('POST', 'billing/adjust', adjust)
    .on('POST', 'billing/undo', undo)
    .on('POST', 'billing/draft', draftInvoice)
    .on('POST', 'billing/line', line)
    .on('POST', 'billing/comment', comment)
    .on('POST', 'billing/pdf', pdf)
    .on('POST', 'billing/post', post)
    .on('POST', 'billing/note', addNote)
    .on('POST', 'billing/note-status', noteStatus)
    .on('POST', 'billing/diagnose', diagnose)
    .on('GET', 'billing/settings', settings)
    .on('POST', 'billing/settings', settingsSet)
}
