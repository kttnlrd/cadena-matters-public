import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Matter } from '../lib/db'
import { listStaff } from '../lib/db'
import {
  applyAdjust, createDraft, groupBatches, listBalances, listMatterAdjustments, listMatterInvoices, listMatterWip,
  previewAdjust, sumNet, undoAdjustment, wipKey, type AdjustPreviewRow,
} from '../lib/billing'
import { formatDate, formatMinutes, formatMoney, parseAmount } from '../lib/logic'
import { canBill, usePerms } from '../lib/perms'
import { ErrorBox, StatusBadge, errText, useLoad } from './common'
import BillingNotes from './billing/BillingNotes'
import WhyNotBilled from './billing/WhyNotBilled'
import './billing/billing.css'

export default function MatterBilling({ matter }: { matter: Matter }) {
  const perms = usePerms()
  const navigate = useNavigate()
  const wip = useLoad(() => listMatterWip(matter.id), [matter.id])
  const adjustments = useLoad(() => listMatterAdjustments(matter.id), [matter.id])
  const invoices = useLoad(() => listMatterInvoices(matter.id), [matter.id])
  const balances = useLoad(listBalances, [])
  const staff = useLoad(listStaff, [])

  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState('')
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<AdjustPreviewRow[] | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [undoing, setUndoing] = useState<string | null>(null)
  const [why, setWhy] = useState(false)

  const items = wip.data ?? []
  const canPrepare = canBill(perms, 'prepare')
  const tickedItems = items.filter((i) => ticked.has(wipKey(i)))
  const tickedTotal = sumNet(items, ticked)
  const tickedRecorded = tickedItems.reduce((s, i) => s + i.recorded, 0)
  const tickedAdj = tickedItems.reduce((s, i) => s + i.adjustment, 0)
  const staffName = new Map((staff.data ?? []).map((s) => [s.id, s.initials]))
  const itemById = new Map(items.map((i) => [wipKey(i), i]))
  const batches = groupBatches(adjustments.data ?? [])

  const reloadAll = async () => {
    setTicked(new Set())
    setPreview(null)
    await Promise.all([wip.reload(), adjustments.reload(), invoices.reload(), balances.reload()])
  }

  const run = async (fn: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  const toggle = (k: string) => {
    setPreview(null)
    setTicked((s) => {
      const n = new Set(s)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
  }
  const allTicked = items.length > 0 && ticked.size === items.length
  const toggleAll = () => {
    setPreview(null)
    setTicked(allTicked ? new Set() : new Set(items.map(wipKey)))
  }

  const doPreview = () =>
    run(async () => {
      const t = target.trim() === '0' ? 0 : parseAmount(target)
      if (t === null) throw new Error('Enter a target total, for example 1,500.00')
      if (!tickedItems.length) throw new Error('Tick the items to adjust')
      setPreview(await previewAdjust(tickedItems, t))
    })

  const doApply = () =>
    run(async () => {
      const t = target.trim() === '0' ? 0 : parseAmount(target)
      if (t === null) throw new Error('Enter a target total')
      if (!reason.trim()) throw new Error('A reason is required')
      await applyAdjust(tickedItems, t, reason.trim())
      setTarget('')
      setReason('')
      await reloadAll()
    })

  const doUndo = (batch: string) =>
    run(async () => {
      await undoAdjustment(batch)
      setUndoing(null)
      await reloadAll()
    })

  const draftFromTicked = () =>
    run(async () => {
      if (!tickedItems.length) throw new Error('Tick the items for the draft')
      const id = await createDraft(matter.id, {
        timeIds: tickedItems.filter((i) => i.kind === 'time').map((i) => i.id),
        disbIds: tickedItems.filter((i) => i.kind === 'disbursement').map((i) => i.id),
      })
      navigate(`/billing/invoices/${id}`)
    })

  const draftFromRange = () =>
    run(async () => {
      const id = await createDraft(matter.id, { from: from || null, to: to || null })
      navigate(`/billing/invoices/${id}`)
    })

  const previewTotal = preview ? preview.reduce((s, r) => s + r.net_after, 0) : 0

  return (
    <>
      {why && (
        <WhyNotBilled
          matterId={matter.id} staff={staff.data ?? []} from={from || undefined} to={to || undefined}
          onClose={() => setWhy(false)}
        />
      )}
      <ErrorBox
        error={error ?? wip.error ?? adjustments.error ?? invoices.error ?? balances.error ?? staff.error}
      />

      <BillingNotes matterId={matter.id} staff={staff.data ?? []} />

      <div className="panel">
        <div className="row center">
          <h2 className="grow" style={{ margin: 0 }}>Unbilled WIP</h2>
          <button onClick={() => setWhy(true)} title="Time and disbursements that are not in unbilled WIP, and why">
            Why didn&apos;t this bill?
          </button>
        </div>
        <table>
          <thead>
            <tr>
              <th><input type="checkbox" aria-label="Tick all" checked={allTicked} onChange={toggleAll} /></th>
              <th>Date</th><th>Type</th><th>By</th><th>Description</th><th className="num">Time</th>
              <th className="num">Recorded</th><th className="num">Adjustment</th><th className="num">Net</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={wipKey(i)}>
                <td>
                  <input
                    type="checkbox" aria-label={`Tick ${i.description}`}
                    checked={ticked.has(wipKey(i))} onChange={() => toggle(wipKey(i))}
                  />
                </td>
                <td>{formatDate(i.item_date)}</td>
                <td>{i.kind === 'time' ? 'Time' : 'Disb.'}</td>
                <td>{i.staff_id ? staffName.get(i.staff_id) : ''}</td>
                <td>{i.description}</td>
                <td className="num">{i.minutes ? formatMinutes(i.minutes) : ''}</td>
                <td className="num">{formatMoney(i.recorded)}</td>
                <td className={`num ${i.adjustment < 0 ? 'bad' : ''}`}>{i.adjustment ? formatMoney(i.adjustment) : ''}</td>
                <td className="num">{formatMoney(i.net)}</td>
              </tr>
            ))}
            {!items.length && <tr><td colSpan={9} className="muted">{wip.loading ? 'Loading…' : 'No unbilled WIP.'}</td></tr>}
            {items.length > 0 && (
              <>
                <tr className="total">
                  <td colSpan={6}>All unbilled</td>
                  <td className="num">{formatMoney(items.reduce((s, i) => s + i.recorded, 0))}</td>
                  <td className="num">{formatMoney(items.reduce((s, i) => s + i.adjustment, 0))}</td>
                  <td className="num">{formatMoney(items.reduce((s, i) => s + i.net, 0))}</td>
                </tr>
                <tr className="total">
                  <td colSpan={6}>Ticked ({tickedItems.length})</td>
                  <td className="num">{formatMoney(tickedRecorded)}</td>
                  <td className="num">{formatMoney(tickedAdj)}</td>
                  <td className="num">{formatMoney(tickedTotal)}</td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      {canPrepare && (
        <div className="panel">
          <h2>Adjust to target</h2>
          <div className="row">
            <label>
              Target total for ticked items
              <input
                className="amt-input" value={target} placeholder={formatMoney(tickedTotal)}
                onChange={(e) => { setTarget(e.target.value); setPreview(null) }}
              />
            </label>
            <label className="grow">
              Reason
              <input value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <button disabled={busy || !tickedItems.length} onClick={() => void doPreview()}>Preview</button>
          </div>
          {preview && (
            <>
              <table style={{ marginTop: 8 }}>
                <thead>
                  <tr><th>Item</th><th className="num">Before</th><th className="num">After</th><th className="num">Change</th></tr>
                </thead>
                <tbody>
                  {preview.map((r) => {
                    const it = itemById.get(`${r.item_kind}:${r.item_id}`)
                    return (
                      <tr key={r.item_id}>
                        <td>{it ? `${formatDate(it.item_date)} ${it.description}` : r.item_id}</td>
                        <td className="num">{formatMoney(r.net_before)}</td>
                        <td className="num preview-after">{formatMoney(r.net_after)}</td>
                        <td className="num">{formatMoney(r.net_after - r.net_before)}</td>
                      </tr>
                    )
                  })}
                  <tr className="total">
                    <td>Total</td>
                    <td className="num">{formatMoney(preview.reduce((s, r) => s + r.net_before, 0))}</td>
                    <td className="num">{formatMoney(previewTotal)}</td>
                    <td className="num">{formatMoney(previewTotal - preview.reduce((s, r) => s + r.net_before, 0))}</td>
                  </tr>
                </tbody>
              </table>
              <div className="row" style={{ marginTop: 8 }}>
                <button className="primary" disabled={busy || !reason.trim()} onClick={() => void doApply()}>Apply</button>
                <button onClick={() => setPreview(null)}>Cancel</button>
                {!reason.trim() && <span className="muted">Enter a reason to apply.</span>}
              </div>
            </>
          )}
        </div>
      )}

      {canPrepare && (
        <div className="panel">
          <h2>Create draft invoice</h2>
          <div className="row">
            <button className="primary" disabled={busy || !tickedItems.length} onClick={() => void draftFromTicked()}>
              Draft from ticked items ({tickedItems.length})
            </button>
            <span className="muted">or</span>
            <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button disabled={busy} onClick={() => void draftFromRange()}>
              {from || to ? 'Draft from date range' : 'Draft from all unbilled'}
            </button>
          </div>
        </div>
      )}

      <div className="panel">
        <h2>Adjustment history</h2>
        <table>
          <thead>
            <tr><th>When</th><th>By</th><th>Reason</th><th className="num">Items</th><th className="num">Change</th><th /></tr>
          </thead>
          <tbody>
            {batches.map((b) => (
              <tr key={b.batch_id}>
                <td>{formatDate(b.created_at)}</td>
                <td>{staffName.get(b.created_by) ?? ''}</td>
                <td>{b.reason}</td>
                <td className="num">{b.count}</td>
                <td className={`num ${b.total < 0 ? 'bad' : ''}`}>{formatMoney(b.total)}</td>
                <td>
                  {canPrepare && (undoing === b.batch_id ? (
                    <>
                      <button className="sm danger" disabled={busy} onClick={() => void doUndo(b.batch_id)}>Confirm undo</button>{' '}
                      <button className="sm" onClick={() => setUndoing(null)}>Cancel</button>
                    </>
                  ) : (
                    <button className="sm" onClick={() => setUndoing(b.batch_id)}>Undo</button>
                  ))}
                </td>
              </tr>
            ))}
            {!batches.length && <tr><td colSpan={6} className="muted">No adjustments.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="panel">
        <h2>Invoices</h2>
        <table>
          <thead>
            <tr><th>Number</th><th>Date</th><th>Due</th><th className="num">Total</th><th className="num">Owing</th><th>Status</th></tr>
          </thead>
          <tbody>
            {(invoices.data ?? []).map((i) => (
              <tr key={i.id}>
                <td><Link to={`/billing/invoices/${i.id}`}>{i.number ?? 'Draft'}</Link></td>
                <td>{formatDate(i.invoice_date)}</td>
                <td>{formatDate(i.due_date)}</td>
                <td className="num">{formatMoney(i.total)}</td>
                <td className="num">{i.status === 'posted' ? formatMoney(balances.data?.get(i.id)?.owing ?? 0) : ''}</td>
                <td><StatusBadge status={i.status} /></td>
              </tr>
            ))}
            {!invoices.data?.length && <tr><td colSpan={6} className="muted">No invoices.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}
