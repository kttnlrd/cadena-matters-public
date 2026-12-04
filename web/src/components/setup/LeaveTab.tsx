import { useState, type FormEvent } from 'react'
import { formatDate, toIsoDate } from '../../lib/logic'
import { addLeave, deleteLeave, listAllStaff, listLeave, type LeaveKind } from '../../lib/setup'
import { ErrorBox, errText, useLoad } from '../common'
import './setup.css'

const KINDS: LeaveKind[] = ['annual', 'personal', 'public_holiday', 'other']

export default function LeaveTab() {
  const staff = useLoad(listAllStaff, [])
  const leave = useLoad(listLeave, [])
  const today = toIsoDate(new Date())
  const [f, setF] = useState({ staff_id: '', starts_on: today, ends_on: today, kind: 'annual' as LeaveKind, note: '' })
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [showPast, setShowPast] = useState(false)

  const name = (id: string) => staff.data?.find((s) => s.id === id)?.display_name ?? ''
  const rows = (leave.data ?? []).filter((l) => showPast || l.ends_on >= today)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (f.ends_on < f.starts_on) return setError('End date is before the start date')
    try {
      await addLeave({ ...f, note: f.note.trim() })
      setF({ ...f, note: '' })
      await leave.reload()
    } catch (err) {
      setError(errText(err))
    }
  }

  async function remove(id: string) {
    setError(null)
    try {
      await deleteLeave(id)
      setConfirm(null)
      await leave.reload()
    } catch (err) {
      setError(errText(err))
    }
  }

  return (
    <div className="panel">
      <h2>Leave</h2>
      <form className="row" onSubmit={submit}>
        <label>
          Person
          <select required value={f.staff_id} onChange={(e) => setF({ ...f, staff_id: e.target.value })}>
            <option value="">Choose…</option>
            {(staff.data ?? []).filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
          </select>
        </label>
        <label>From<input type="date" required value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} /></label>
        <label>To<input type="date" required value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></label>
        <label>
          Kind
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LeaveKind })}>
            {KINDS.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}
          </select>
        </label>
        <label className="grow">Note<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <button className="primary btn-sm">Add</button>
      </form>
      <ErrorBox error={error ?? leave.error ?? staff.error} />
      <div className="row center" style={{ margin: '10px 0 4px' }}>
        <label className="inline">
          <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} />Show past leave
        </label>
      </div>
      <table>
        <thead><tr><th>Person</th><th>From</th><th>To</th><th>Kind</th><th>Note</th><th /></tr></thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id}>
              <td>{name(l.staff_id)}</td>
              <td>{formatDate(l.starts_on)}</td>
              <td>{formatDate(l.ends_on)}</td>
              <td>{l.kind.replace('_', ' ')}</td>
              <td>{l.note}</td>
              <td>
                {confirm === l.id ? (
                  <span className="confirm-inline">
                    <span>Delete this entry?</span>
                    <button className="btn-sm danger" onClick={() => void remove(l.id)}>Delete</button>
                    <button className="btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                  </span>
                ) : (
                  <button className="btn-sm" onClick={() => setConfirm(l.id)}>Delete</button>
                )}
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={6} className="muted">No upcoming leave.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
