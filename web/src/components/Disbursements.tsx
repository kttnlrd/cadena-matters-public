import { useState, type FormEvent } from 'react'
import type { Matter } from '../lib/db'
import { formatDate, formatMoney, parseAmount, toIsoDate } from '../lib/logic'
import {
  addDisbursement, deleteDisbursement, listDisbursements, updateDisbursement,
  type Disbursement, type DisbursementInput,
} from '../lib/matter'
import { ErrorBox, StatusBadge, errText, useLoad, useStaff } from './common'
import './matter/matter.css'

type Form = {
  incurred_on: string
  kind: 'soft' | 'hard'
  supplier: string
  supplier_ref: string
  description: string
  amount: string
  gst: string
  gstEdited: boolean
  billable: boolean
}

const blank = (): Form => ({
  incurred_on: toIsoDate(new Date()), kind: 'hard', supplier: '', supplier_ref: '', description: '',
  amount: '', gst: '', gstEdited: false, billable: true,
})

const fromRow = (d: Disbursement): Form => ({
  incurred_on: d.incurred_on, kind: d.kind, supplier: d.supplier, supplier_ref: d.supplier_ref,
  description: d.description, amount: String(d.amount_ex_gst), gst: String(d.gst), gstEdited: true, billable: d.billable,
})

const autoGst = (amount: string) => {
  const a = parseAmount(amount)
  return a === null ? '' : (Math.round(a * 10) / 100).toFixed(2)
}

function DisbForm({ initial, label, onSubmit, onCancel }: {
  initial: Form
  label: string
  onSubmit: (d: DisbursementInput) => Promise<void>
  onCancel?: () => void
}) {
  const [f, setF] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const gstShown = f.gstEdited ? f.gst : autoGst(f.amount)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const amount = parseAmount(f.amount)
    const gst = gstShown === '' ? 0 : parseAmount(gstShown)
    if (amount === null || amount <= 0) return setError('Amount must be greater than nil')
    if (gst === null || gst < 0) return setError('GST is not a valid amount')
    setBusy(true)
    try {
      await onSubmit({
        incurred_on: f.incurred_on, kind: f.kind, supplier: f.supplier.trim(), supplier_ref: f.supplier_ref.trim(),
        description: f.description.trim(), amount_ex_gst: amount, gst, billable: f.billable,
      })
      if (!onCancel) setF(blank())
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <div className="row">
        <label>Date<input type="date" required value={f.incurred_on} onChange={(e) => setF({ ...f, incurred_on: e.target.value })} /></label>
        <label>
          Kind
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'soft' | 'hard' })}>
            <option value="hard">Hard (paid to supplier)</option>
            <option value="soft">Soft (in-house)</option>
          </select>
        </label>
        <label>Supplier<input value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} /></label>
        <label>Supplier ref<input className="m-narrow" value={f.supplier_ref} onChange={(e) => setF({ ...f, supplier_ref: e.target.value })} /></label>
        <label className="grow">Description<input required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label>Amount ex GST<input required className="m-narrow" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label>
          GST {f.gstEdited ? '' : '(10% auto)'}
          <input
            className="m-narrow"
            value={gstShown}
            onChange={(e) => setF({ ...f, gst: e.target.value, gstEdited: true })}
          />
        </label>
        {f.gstEdited && <button type="button" className="btn-sm" onClick={() => setF({ ...f, gstEdited: false })}>Auto GST</button>}
        <label className="inline"><input type="checkbox" checked={f.billable} onChange={(e) => setF({ ...f, billable: e.target.checked })} />Billable</label>
        <button className="primary btn-sm" disabled={busy}>{label}</button>
        {onCancel && <button type="button" className="btn-sm" onClick={onCancel}>Cancel</button>}
      </div>
      <ErrorBox error={error} />
    </form>
  )
}

export default function Disbursements({ matter: m, onChanged }: { matter: Matter; onChanged?: () => void }) {
  const staff = useStaff()
  const list = useLoad(() => listDisbursements(m.id), [m.id])
  const [editing, setEditing] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const changed = async () => {
    await list.reload()
    onChanged?.()
  }

  async function remove(id: string) {
    setError(null)
    try {
      await deleteDisbursement(id)
      setConfirm(null)
      await changed()
    } catch (e) {
      setError(errText(e))
    }
  }

  const rows = list.data ?? []
  const locked = (d: Disbursement) => d.status === 'billed' || !!d.invoice_id

  return (
    <>
      <DisbForm
        initial={blank()}
        label="Add"
        onSubmit={async (d) => {
          await addDisbursement(m.id, staff.id, d)
          await changed()
        }}
      />
      <ErrorBox error={error ?? list.error} />
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th>Date</th><th>Kind</th><th>Supplier</th><th>Ref</th><th>Description</th>
              <th className="num">Ex GST</th><th className="num">GST</th><th>Billable</th><th>Status</th><th>Invoice</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((d) =>
              editing === d.id ? (
                <tr key={d.id}>
                  <td colSpan={11}>
                    <DisbForm
                      initial={fromRow(d)}
                      label="Save"
                      onCancel={() => setEditing(null)}
                      onSubmit={async (v) => {
                        await updateDisbursement(d.id, v)
                        setEditing(null)
                        await changed()
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={d.id}>
                  <td>{formatDate(d.incurred_on)}</td>
                  <td>{d.kind}</td>
                  <td>{d.supplier}</td>
                  <td>{d.supplier_ref}</td>
                  <td>{d.description}</td>
                  <td className="num">{formatMoney(d.amount_ex_gst)}</td>
                  <td className="num">{formatMoney(d.gst)}</td>
                  <td>{d.billable ? 'Yes' : 'No'}</td>
                  <td><StatusBadge status={d.status} /></td>
                  <td>{d.invoice_number ?? (d.invoice_id ? 'Draft' : '')}</td>
                  <td>
                    {locked(d) ? (
                      <span className="muted">Billed</span>
                    ) : confirm === d.id ? (
                      <span className="confirm-inline">
                        <span>Delete?</span>
                        <button className="btn-sm danger" onClick={() => void remove(d.id)}>Delete</button>
                        <button className="btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                      </span>
                    ) : (
                      <div className="row center">
                        <button className="btn-sm" onClick={() => setEditing(d.id)}>Edit</button>
                        <button className="btn-sm" onClick={() => setConfirm(d.id)}>Delete</button>
                      </div>
                    )}
                  </td>
                </tr>
              ),
            )}
            {!rows.length && <tr><td colSpan={11} className="muted">No disbursements on this matter.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}
