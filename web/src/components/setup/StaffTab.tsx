import { useState, type FormEvent } from 'react'
import type { Role } from '../../lib/db'
import { formatMoney, parseAmount } from '../../lib/logic'
import { addStaff, listAllStaff, updateStaff, type StaffFull, type StaffPatch } from '../../lib/setup'
import { ErrorBox, errText, useLoad } from '../common'
import './setup.css'

const ROLES: Role[] = ['admin', 'fee_earner', 'support', 'accounts']

type Form = {
  display_name: string
  initials: string
  email: string
  role: Role
  default_rate: string
  target_hours_per_day: string
  billing_target_annual: string
  active: boolean
}

const blank: Form = {
  display_name: '', initials: '', email: '', role: 'fee_earner', default_rate: '0',
  target_hours_per_day: '6', billing_target_annual: '', active: true,
}

const toForm = (s: StaffFull): Form => ({
  display_name: s.display_name, initials: s.initials, email: s.email, role: s.role,
  default_rate: String(s.default_rate), target_hours_per_day: String(s.target_hours_per_day),
  billing_target_annual: s.billing_target_annual === null ? '' : String(s.billing_target_annual),
  active: s.active,
})

function StaffForm({ initial, onSave, onCancel, label }: {
  initial: Form
  onSave: (p: StaffPatch) => Promise<void>
  onCancel?: () => void
  label: string
}) {
  const [f, setF] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const rate = parseAmount(f.default_rate)
    const hours = Number(f.target_hours_per_day)
    const target = f.billing_target_annual.trim() ? parseAmount(f.billing_target_annual) : null
    if (rate === null || rate < 0) return setError('Default rate is not a valid amount')
    if (!Number.isFinite(hours) || hours < 0 || hours > 24) return setError('Target hours per day must be between 0 and 24')
    if (f.billing_target_annual.trim() && target === null) return setError('Annual billing target is not a valid amount')
    setBusy(true)
    try {
      await onSave({
        display_name: f.display_name.trim(), initials: f.initials.trim().toUpperCase(), email: f.email,
        role: f.role, default_rate: rate, target_hours_per_day: hours, billing_target_annual: target, active: f.active,
      })
      if (!onCancel) setF(blank)
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="grid2">
        <label>Name<input required value={f.display_name} onChange={set('display_name')} /></label>
        <label>Initials<input required maxLength={6} value={f.initials} onChange={set('initials')} /></label>
        <label>Email<input required type="email" value={f.email} onChange={set('email')} /></label>
        <label>
          Role
          <select value={f.role} onChange={set('role')}>
            {ROLES.map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
          </select>
        </label>
        <label>Default rate (per hour)<input value={f.default_rate} onChange={set('default_rate')} /></label>
        <label>Target hours per day<input value={f.target_hours_per_day} onChange={set('target_hours_per_day')} /></label>
        <label>Annual billing target<input value={f.billing_target_annual} onChange={set('billing_target_annual')} /></label>
        <label className="inline" style={{ alignSelf: 'end' }}>
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active
        </label>
      </div>
      <ErrorBox error={error} />
      <div className="row center" style={{ marginTop: 8 }}>
        <button className="primary btn-sm" disabled={busy}>{label}</button>
        {onCancel && <button type="button" className="btn-sm" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}

export default function StaffTab() {
  const staff = useLoad(listAllStaff, [])
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  return (
    <>
      <ErrorBox error={staff.error} />
      <div className="panel">
        <div className="row center" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Staff</h2>
          {!adding && <button className="btn-sm" onClick={() => setAdding(true)}>Add staff</button>}
        </div>
        {adding && (
          <div className="panel" style={{ background: 'var(--bg)' }}>
            <StaffForm
              initial={blank}
              label="Add"
              onCancel={() => setAdding(false)}
              onSave={async (p) => {
                await addStaff(p)
                setAdding(false)
                await staff.reload()
              }}
            />
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>Name</th><th>Initials</th><th>Email</th><th>Role</th>
              <th className="num">Rate</th><th className="num">Hrs/day</th><th className="num">Annual target</th>
              <th>Active</th><th />
            </tr>
          </thead>
          <tbody>
            {(staff.data ?? []).map((s) =>
              editing === s.id ? (
                <tr key={s.id}>
                  <td colSpan={9}>
                    <StaffForm
                      initial={toForm(s)}
                      label="Save"
                      onCancel={() => setEditing(null)}
                      onSave={async (p) => {
                        await updateStaff(s.id, p)
                        setEditing(null)
                        await staff.reload()
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={s.id} className={s.active ? '' : 'muted'}>
                  <td>{s.display_name}</td>
                  <td>{s.initials}</td>
                  <td>{s.email}</td>
                  <td>{s.role.replace('_', ' ')}</td>
                  <td className="num">{formatMoney(s.default_rate)}</td>
                  <td className="num">{s.target_hours_per_day}</td>
                  <td className="num">{s.billing_target_annual === null ? '' : formatMoney(s.billing_target_annual)}</td>
                  <td>{s.active ? 'Yes' : 'No'}</td>
                  <td><button className="btn-sm" onClick={() => setEditing(s.id)}>Edit</button></td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}
