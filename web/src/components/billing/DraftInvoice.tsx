import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  addCommentLine, deleteDraft, deleteLine, postInvoice, saveNotes, setSorts, swapSorts, updateLine,
  type FirmSettings, type InvoiceLine, type InvoiceRow,
} from '../../lib/billing'
import { formatMinutes, formatMoney, toIsoDate } from '../../lib/logic'
import { canBill, usePerms } from '../../lib/perms'
import { ErrorBox, errText } from '../common'
import InvoiceDocument from './InvoiceDocument'
import './billing.css'

/** Money input that allows nil (parseAmount in logic.ts rejects zero). */
function parseLineAmount(s: string): number | null {
  const t = s.replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  return Math.round(Number(t) * 100) / 100
}

function LineRow({
  line, index, count, busy, onSave, onMove, onDelete,
}: {
  line: InvoiceLine
  index: number
  count: number
  busy: boolean
  onSave: (patch: Partial<Pick<InvoiceLine, 'description' | 'amount_ex_gst' | 'gst_rate'>>) => void
  onMove: (dir: -1 | 1) => void
  onDelete: () => void
}) {
  const [desc, setDesc] = useState(line.description)
  const [amt, setAmt] = useState(line.amount_ex_gst.toFixed(2))
  const [confirm, setConfirm] = useState(false)
  const isComment = line.kind === 'comment'

  const saveDesc = () => {
    if (desc !== line.description) onSave({ description: desc })
  }
  const saveAmt = () => {
    const v = parseLineAmount(amt)
    if (v === null) return setAmt(line.amount_ex_gst.toFixed(2))
    if (v !== line.amount_ex_gst) onSave({ amount_ex_gst: v })
  }

  return (
    <tr className={isComment ? 'comment' : ''}>
      <td>
        <button className="sm" disabled={busy || index === 0} onClick={() => onMove(-1)} aria-label="Move up">↑</button>{' '}
        <button className="sm" disabled={busy || index === count - 1} onClick={() => onMove(1)} aria-label="Move down">↓</button>
      </td>
      <td className="muted">{isComment ? 'Comment' : line.kind === 'time' ? 'Time' : line.kind === 'disbursement' ? 'Disb.' : 'Fee'}</td>
      <td className="desc-cell">
        <input aria-label="Description" value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={saveDesc} />
      </td>
      <td className="num">{line.minutes ? formatMinutes(line.minutes) : ''}</td>
      <td className="num">
        {!isComment && (
          <input
            aria-label="Amount ex GST" className="amt-input" value={amt}
            onChange={(e) => setAmt(e.target.value)} onBlur={saveAmt}
          />
        )}
      </td>
      <td>
        {!isComment && (
          <select
            aria-label="GST rate" value={line.gst_rate === 0 ? '0' : '0.1'}
            onChange={(e) => onSave({ gst_rate: Number(e.target.value) })}
          >
            <option value="0.1">10%</option>
            <option value="0">0%</option>
          </select>
        )}
      </td>
      <td>
        {confirm ? (
          <>
            <button className="sm danger" disabled={busy} onClick={onDelete}>Confirm</button>{' '}
            <button className="sm" onClick={() => setConfirm(false)}>Cancel</button>
          </>
        ) : (
          <button className="sm" onClick={() => setConfirm(true)}>{isComment ? 'Delete' : 'Remove'}</button>
        )}
      </td>
    </tr>
  )
}

export default function DraftInvoice({
  invoice, lines, firm, onChanged,
}: {
  invoice: InvoiceRow
  lines: InvoiceLine[]
  firm: FirmSettings
  onChanged: () => Promise<void>
}) {
  const perms = usePerms()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [comment, setComment] = useState('')
  const [notes, setNotes] = useState(invoice.notes)
  const [date, setDate] = useState(toIsoDate(new Date()))
  const [dueDays, setDueDays] = useState(String(firm.default_due_days))
  const [preview, setPreview] = useState(false)
  const [confirmPost, setConfirmPost] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const canPrepare = canBill(perms, 'prepare')
  const canPost = canBill(perms, 'post')

  const run = async (fn: () => Promise<void>, reload = true) => {
    setError(null)
    setBusy(true)
    try {
      await fn()
      if (reload) await onChanged()
    } catch (e) {
      setError(errText(e))
      // re-read so inputs show what the database holds
      try { await onChanged() } catch { /* the original error is shown */ }
    } finally {
      setBusy(false)
    }
  }

  const move = (index: number, dir: -1 | 1) => {
    const order = swapSorts(lines, index, dir)
    if (order) void run(() => setSorts(order))
  }

  const addComment = () =>
    run(async () => {
      if (!comment.trim()) throw new Error('Type the comment text')
      const next = lines.reduce((m, l) => Math.max(m, l.sort), 0) + 1
      await addCommentLine(invoice.id, comment.trim(), next)
      setComment('')
    })

  const doPost = () =>
    run(async () => {
      const d = Number(dueDays)
      if (!Number.isInteger(d) || d < 0) throw new Error('Due days must be a whole number')
      await postInvoice(invoice.id, date, d)
      setConfirmPost(false)
    })

  const doDelete = () =>
    run(async () => {
      await deleteDraft(invoice.id)
      navigate('/billing')
    }, false)

  if (preview) {
    const d = Number(dueDays)
    return (
      <>
        <div className="row no-print" style={{ marginBottom: 10 }}>
          <button onClick={() => setPreview(false)}>Back to editing</button>
          <button onClick={() => window.print()}>Print / Save as PDF</button>
          <span className="muted">Preview of the draft: it prints with a DRAFT watermark and no invoice number.</span>
        </div>
        <InvoiceDocument
          invoice={invoice} lines={lines} firm={firm} watermark="DRAFT"
          dueDays={Number.isInteger(d) && d >= 0 ? d : undefined}
        />
      </>
    )
  }

  return (
    <>
      <div className="row no-print" style={{ marginBottom: 10 }}>
        <button onClick={() => setPreview(true)}>Print preview</button>
      </div>
      <div className="panel">
        <div className="row center" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Draft invoice</h2>
          <span className="muted">
            {invoice.clients?.name} · {invoice.matters?.number} {invoice.matters?.title}
          </span>
        </div>
        <ErrorBox error={error} />
        <table>
          <thead>
            <tr><th>Order</th><th>Type</th><th>Description</th><th className="num">Time</th><th className="num">Amount ex GST</th><th>GST</th><th /></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <LineRow
                key={`${l.id}:${l.description}:${l.amount_ex_gst}`}
                line={l} index={i} count={lines.length} busy={busy || !canPrepare}
                onSave={(patch) => void run(() => updateLine(l.id, patch))}
                onMove={(dir) => move(i, dir)}
                onDelete={() => void run(() => deleteLine(l.id))}
              />
            ))}
            {!lines.length && <tr><td colSpan={7} className="muted">No lines.</td></tr>}
          </tbody>
        </table>
        {canPrepare && (
          <div className="row" style={{ marginTop: 8 }}>
            <label className="grow">
              Add comment line
              <input value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
            <button disabled={busy} onClick={() => void addComment()}>Add</button>
          </div>
        )}
        <div className="ti-totals" style={{ marginLeft: 'auto', width: 280, marginTop: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><span>Fees ex GST</span><span>{formatMoney(invoice.fees_ex_gst)}</span></div>
          <div className="row" style={{ justifyContent: 'space-between' }}><span>Disbursements ex GST</span><span>{formatMoney(invoice.disb_ex_gst)}</span></div>
          <div className="row" style={{ justifyContent: 'space-between' }}><span>GST</span><span>{formatMoney(invoice.gst)}</span></div>
          <div className="row" style={{ justifyContent: 'space-between' }}><b>Total</b><b>{formatMoney(invoice.total)}</b></div>
        </div>
      </div>

      <div className="panel">
        <label>
          Notes
          <textarea
            value={notes} disabled={!canPrepare}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => { if (notes !== invoice.notes) void run(() => saveNotes(invoice.id, notes)) }}
          />
        </label>
      </div>

      <div className="panel">
        <h2>Post or delete</h2>
        <div className="row">
          {canPost && (
            <>
              <label>Invoice date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <label>Due in (days)<input className="amt-input" value={dueDays} onChange={(e) => setDueDays(e.target.value)} /></label>
              {confirmPost ? (
                <>
                  <button className="primary" disabled={busy} onClick={() => void doPost()}>Confirm post</button>
                  <button onClick={() => setConfirmPost(false)}>Cancel</button>
                </>
              ) : (
                <button className="primary" disabled={busy || !lines.length} onClick={() => setConfirmPost(true)}>Post invoice</button>
              )}
            </>
          )}
          {canPrepare && (confirmDelete ? (
            <>
              <button className="danger" disabled={busy} onClick={() => void doDelete()}>Confirm delete</button>
              <button onClick={() => setConfirmDelete(false)}>Cancel</button>
            </>
          ) : (
            <button className="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete draft</button>
          ))}
          {!canPost && <span className="muted">You can prepare drafts but not post them.</span>}
        </div>
        <p className="muted" style={{ margin: '6px 0 0' }}>Deleting a draft returns its time and disbursements to unbilled WIP.</p>
      </div>
    </>
  )
}
