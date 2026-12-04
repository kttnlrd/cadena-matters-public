/* eslint-disable @typescript-eslint/no-explicit-any */
// Disbursements: our disbursements table. A CadenaX "soft draft" is a disbursement with status draft (kept in the
// database, not on this computer); posting it sets it to posted (unbilled WIP). Supplier invoices are disbursements with
// a supplier and the supplier's invoice number: there is no separate purchase-invoice draft, so hard/hard-post are 501.
import { fail, must, num, round2, type Ctx, type Router } from './core'
import { canBill, localKey, matterByNumber, readLocal, supabase, whoami } from './session'
import { shortId } from './billshapes'

/** The kinds offered in place of MatterX's disbursement resources: firm charges (soft) and supplier costs (hard), with or without GST. */
export const RESOURCES = {
  soft: [
    { number: 'SOFT', name: 'Firm charge', gstGroup: 'GST 10%', gstRate: 0.1, unitCost: 0, unitPrice: 0 },
    { number: 'SOFT-NOGST', name: 'Firm charge', gstGroup: 'GST free', gstRate: 0, unitCost: 0, unitPrice: 0 },
  ],
  hard: [
    { number: 'HARD', name: 'Paid to a supplier', gstGroup: 'GST 10%', gstRate: 0.1, unitCost: 0, unitPrice: 0 },
    { number: 'HARD-NOGST', name: 'Paid to a supplier', gstGroup: 'GST free', gstRate: 0, unitCost: 0, unitPrice: 0 },
  ],
}
const kindOf = (res: string) => (res.startsWith('HARD') ? 'hard' : res.startsWith('SOFT') ? 'soft' : null)
const rateOf = (res: string) => (res.endsWith('-NOGST') ? 0 : 0.1)
export const resourceOf = (d: { kind: string; gst: number | string }) => (d.kind === 'hard' ? 'HARD' : 'SOFT') + (num(d.gst) > 0 ? '' : '-NOGST')

const SELECT = '*, matters(number)'

export function cxSoftDraft(d: any, ownerEmail: string) {
  return {
    id: d.id, owner: ownerEmail, matter: d.matters?.number ?? '', resource: resourceOf(d), description: d.description,
    quantity: 1, unitPrice: num(d.amount_ex_gst), date: d.incurred_on, amount: num(d.amount_ex_gst), savedAt: d.created_at,
    ...(d.supplier ? { vendor: d.supplier, vendorInvoiceNo: d.supplier_ref } : {}),
  }
}

export function cxDisbEntry(d: any) {
  const open = d.status === 'posted' && !d.invoice_id
  return {
    id: d.id, entryNumber: shortId(d.id), kind: d.kind === 'hard' ? 'Hard' : 'Soft',
    status: open ? 'Open' : d.status === 'billed' ? 'Invoiced' : d.invoice_id ? 'On Draft Invoice' : d.status === 'written_off' ? 'Written off' : d.status,
    resourceNumber: resourceOf(d), resourceName: d.kind === 'hard' ? (d.supplier || 'Supplier') : 'Firm charge', description: d.description,
    quantity: 1, unitPrice: num(d.amount_ex_gst), amount: num(d.amount_ex_gst), date: d.incurred_on, document: '',
    supplierInvoice: d.kind === 'hard' && d.supplier_ref ? d.supplier_ref : null, supplierLine: null,
    billable: !!d.billable, chargeable: !!d.billable, cancellable: open,
  }
}

async function vendors(): Promise<{ number: string; name: string }[]> {
  const rows = must(await supabase.from('disbursements').select('supplier').neq('supplier', '').limit(5000)) as any[]
  return [...new Set(rows.map((r) => r.supplier as string))].sort().map((s) => ({ number: s, name: s }))
}

async function options() {
  await readGate()
  const v = await vendors()
  return { ...RESOURCES, vendors: v, hardUnavailable: v.length ? null : 'No suppliers are on record yet. Enter the first supplier disbursement on the matter page (Clients, then the matter).', writesOn: await writesOn() }
}

async function writesOn(): Promise<boolean> { return readLocal<boolean>(await localKey('billingWrites'), true) }
async function readGate() { return whoami() }
async function writeGate() {
  const w = await whoami()
  if (!canBill(w.perms, 'prepare')) fail(403, 'Changing disbursements is switched off for you in CadenaX permissions. Ask an administrator if you need it.')
  return w
}

async function matterDisb(c: Ctx) {
  const w = await readGate()
  const n = c.q('number').trim()
  if (!n || n.length > 20) fail(400, 'Which matter?')
  const m = await matterByNumber(n)
  const rows = must(await supabase.from('disbursements').select(SELECT).eq('matter_id', m.id).order('incurred_on').order('created_at')) as any[]
  return {
    number: m.number, environment: 'Production',
    entries: rows.filter((d) => d.status !== 'draft').map(cxDisbEntry),
    softDrafts: rows.filter((d) => d.status === 'draft').map((d) => cxSoftDraft(d, w.staff.email)),
    hardDrafts: [], hardUnavailable: null,
    canWrite: canBill(w.perms, 'prepare'), writesOn: await writesOn(),
    postedHard: 'A billed disbursement is corrected by a credit on the invoice.',
    ...(c.q('options') === '1' ? { ...RESOURCES, vendors: await vendors(), stageProblem: null } : {}),
  }
}

async function mine(c: Ctx) {
  const w = await readGate()
  let q = supabase.from('disbursements').select(SELECT).eq('created_by', w.staff.id).eq('status', 'draft')
  if (c.q('from')) q = q.gte('incurred_on', c.q('from'))
  if (c.q('to')) q = q.lte('incurred_on', c.q('to'))
  const rows = must(await q.order('incurred_on')) as any[]
  return { drafts: rows.map((d) => cxSoftDraft(d, w.staff.email)) }
}

async function softSave(c: Ctx) {
  const b = c.body ?? {}
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? ''))) fail(400, 'Choose the date of the disbursement.')
  const number = String(b.number ?? '').trim()
  if (!number || number.length > 20) fail(400, 'Which matter?')
  const res = String(b.resource ?? '').trim()
  const kind = kindOf(res)
  if (!kind) fail(400, 'Which kind of disbursement?')
  const description = String(b.description ?? '').replace(/\n/g, ' ').trim()
  if (!description || description.length > 100) fail(400, 'A description is 1 to 100 characters.')
  const q = Number(b.quantity ?? 1), p = Number(b.unitPrice)
  if (!(q > 0 && q < 1e6)) fail(400, 'Enter the quantity (more than 0).')
  if (!(p > 0 && p < 1e6)) fail(400, 'Enter the unit price (more than 0).')
  const vendor = String(b.vendor ?? '').trim(), vinv = String(b.vendorInvoiceNo ?? '').trim()
  if (vendor && (!vinv || vinv.length > 35)) fail(400, 'Enter the supplier and their invoice number (up to 35 characters).')
  const w = await whoami()
  const m = await matterByNumber(number)
  const amount = round2(round2(q) * round2(p))
  const row = {
    matter_id: m.id, incurred_on: b.date, description, amount_ex_gst: amount, gst: round2(amount * rateOf(res)), kind,
    supplier: vendor, supplier_ref: vendor ? vinv : '',
  }
  let saved: any
  if (b.id) {
    const up = must(await supabase.from('disbursements').update(row).eq('id', String(b.id)).eq('status', 'draft').select(SELECT)) as any[]
    if (!up.length) fail(404, "That draft isn't here any more. Refresh.")
    saved = up[0]
  } else {
    saved = must(await supabase.from('disbursements').insert({ ...row, status: 'draft', billable: true, created_by: w.staff.id }).select(SELECT).single())
  }
  return { draft: cxSoftDraft(saved, w.staff.email) }
}

async function softDelete(c: Ctx) {
  await whoami()
  const del = must(await supabase.from('disbursements').delete().eq('id', String(c.body?.id ?? '')).eq('status', 'draft').select('id')) as any[]
  if (!del.length) fail(404, "That draft isn't here any more. Refresh.")
  return { ok: true }
}

/** Post a draft (post_disbursements: the person who entered it, or billing prepare). */
async function softPost(c: Ctx) {
  await whoami()
  if (!(await writesOn())) fail(400, 'Refused: Billing changes are switched off. Turn on "Allow billing changes" in Settings > Billing.')
  const id = String(c.body?.id ?? '')
  const row = must(await supabase.from('disbursements').select('id, status').eq('id', id).maybeSingle()) as any
  if (!row || row.status !== 'draft') fail(404, "That draft isn't here any more. Refresh.")
  must(await supabase.rpc('post_disbursements', { p_ids: [id] }))
  const e = cxDisbEntry(must(await supabase.from('disbursements').select(SELECT).eq('id', id).single()))
  return { wipEntryNo: e.entryNumber, documentNo: null, amount: e.amount, status: e.status, entry: e, postedIds: [id] }
}

/** Cancel an open disbursement: it is deleted (our schema has no cancelled status), so it leaves unbilled WIP. */
async function softCancel(c: Ctx) {
  await writeGate()
  if (!(await writesOn())) fail(400, 'Refused: Billing changes are switched off. Turn on "Allow billing changes" in Settings > Billing.')
  const n = String(c.body?.number ?? '').trim()
  if (!n || n.length > 20) fail(400, 'Which matter?')
  const entry = String(c.body?.entryNumber ?? '').trim().toLowerCase()
  if (!entry) fail(400, 'Which WIP entry?')
  const m = await matterByNumber(n)
  const rows = (must(await supabase.from('disbursements').select('id, status, invoice_id').eq('matter_id', m.id)) as any[]).filter((d) => d.id.toLowerCase().startsWith(entry))
  if (rows.length !== 1) fail(404, `WIP entry ${entry} not found.`)
  if (rows[0].status !== 'posted' || rows[0].invoice_id) fail(400, `Refused: WIP entry ${entry} is not open; only an open one can be cancelled.`)
  must(await supabase.from('disbursements').delete().eq('id', rows[0].id).eq('status', 'posted').is('invoice_id', null))
  return { entryNumber: entry, entry: null }
}

export function disbRoutes(r: Router): void {
  r.on('GET', 'disbursements', matterDisb)
    .on('GET', 'disbursements/options', options)
    .on('GET', 'disbursements/mine', mine)
    .on('POST', 'disbursements/soft', softSave)
    .on('POST', 'disbursements/soft-delete', softDelete)
    .on('POST', 'disbursements/soft-post', softPost)
    .on('POST', 'disbursements/draft-post', softPost)
    .on('POST', 'disbursements/soft-cancel', softCancel)
    .on('POST', 'disbursements/hard', () => fail(501, 'Not available in the web version yet: POST disbursements/hard (enter a supplier disbursement as a draft with its supplier and invoice number)'))
    .on('POST', 'disbursements/hard-delete', () => fail(501, 'Not available in the web version yet: POST disbursements/hard-delete'))
    .on('POST', 'disbursements/hard-post', () => fail(501, 'Not available in the web version yet: POST disbursements/hard-post'))
}
