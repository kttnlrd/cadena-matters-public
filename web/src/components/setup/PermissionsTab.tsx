import { useState } from 'react'
import {
  listAllStaff, listPermissions, roleDefault, savePermissions, type StaffFull, type StaffPerm,
} from '../../lib/setup'
import { ErrorBox, errText, useLoad } from '../common'
import './setup.css'

type Key = 'billing' | 'trust' | 'finance' | 'others_time' | 'setup'
const COLS: { key: Key; label: string; opts: string[] }[] = [
  { key: 'billing', label: 'Billing', opts: ['none', 'read', 'prepare', 'post'] },
  { key: 'trust', label: 'Trust', opts: ['none', 'read', 'post'] },
  { key: 'finance', label: 'Finance', opts: ['no', 'yes'] },
  { key: 'others_time', label: "Others' time", opts: ['no', 'yes'] },
  { key: 'setup', label: 'Setup', opts: ['no', 'yes'] },
]

const show = (v: string | boolean | null) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : (v ?? ''))
const parse = (key: Key, v: string): StaffPerm[Key] => {
  if (v === '') return null
  return (key === 'finance' || key === 'others_time' || key === 'setup' ? v === 'yes' : v) as StaffPerm[Key]
}

function Row({ s, saved, onSaved }: { s: StaffFull; saved: StaffPerm | undefined; onSaved: () => Promise<void> }) {
  const base: StaffPerm = saved ?? { staff_id: s.id, billing: null, trust: null, finance: null, others_time: null, setup: null }
  const [p, setP] = useState(base)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const def = roleDefault(s.role)
  const dirty = COLS.some((c) => p[c.key] !== base[c.key])

  if (s.role === 'admin') {
    return (
      <tr>
        <td>{s.display_name} <span className="muted">(admin)</span></td>
        {COLS.map((c) => <td key={c.key} className="muted">{show(def[c.key])}</td>)}
        <td className="muted">Admins always have everything</td>
      </tr>
    )
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await savePermissions(p)
      await onSaved()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <tr className={dirty ? 'dirty' : ''}>
        <td>{s.display_name} <span className="muted">({s.role.replace('_', ' ')})</span></td>
        {COLS.map((c) => (
          <td key={c.key}>
            <select
              aria-label={`${c.label} for ${s.display_name}`}
              className={p[c.key] === null ? 'is-default' : ''}
              value={show(p[c.key])}
              onChange={(e) => setP({ ...p, [c.key]: parse(c.key, e.target.value) })}
            >
              <option value="">Role default ({show(def[c.key])})</option>
              {c.opts.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </td>
        ))}
        <td>
          <div className="row center">
            <button className="primary btn-sm" disabled={!dirty || busy} onClick={() => void save()}>Save</button>
            {dirty && <button className="btn-sm" onClick={() => setP(base)}>Reset</button>}
          </div>
        </td>
      </tr>
      {error && <tr><td colSpan={7}><ErrorBox error={error} /></td></tr>}
    </>
  )
}

export default function PermissionsTab() {
  const staff = useLoad(listAllStaff, [])
  const perms = useLoad(listPermissions, [])
  return (
    <div className="panel">
      <h2>Permissions</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Grey means the person gets the role default shown. Pick a value to override it; pick "Role default" to clear the override.
      </p>
      <ErrorBox error={staff.error ?? perms.error} />
      <table className="perm-grid">
        <thead>
          <tr><th>Person</th>{COLS.map((c) => <th key={c.key}>{c.label}</th>)}<th /></tr>
        </thead>
        <tbody>
          {(staff.data ?? []).filter((s) => s.active).map((s) => {
            const saved = perms.data?.find((p) => p.staff_id === s.id)
            return (
              <Row key={s.id + JSON.stringify(saved ?? null)} s={s} saved={saved} onSaved={perms.reload} />
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
