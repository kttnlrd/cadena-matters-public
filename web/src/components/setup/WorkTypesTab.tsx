import { useState, type FormEvent } from 'react'
import { addWorkType, listWorkTypes, updateWorkType, type WorkType } from '../../lib/setup'
import { ErrorBox, errText, useLoad } from '../common'
import './setup.css'

export default function WorkTypesTab() {
  const types = useLoad(listWorkTypes, [])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [edit, setEdit] = useState({ name: '', chargeable: true })
  const [nw, setNw] = useState({ code: '', name: '', chargeable: true })

  async function run(fn: () => Promise<void>) {
    setError(null)
    try {
      await fn()
      await types.reload()
    } catch (e) {
      setError(errText(e))
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault()
    const code = nw.code.trim().toUpperCase()
    if (!/^[A-Z0-9_-]{1,20}$/.test(code)) return setError('Code must be 1 to 20 letters, digits, - or _')
    await run(async () => {
      await addWorkType({ code, name: nw.name.trim(), chargeable: nw.chargeable, active: true })
      setNw({ code: '', name: '', chargeable: true })
    })
  }

  const startEdit = (w: WorkType) => {
    setEditing(w.code)
    setEdit({ name: w.name, chargeable: w.chargeable })
  }

  return (
    <div className="panel">
      <h2>Work types</h2>
      <ErrorBox error={error ?? types.error} />
      <table>
        <thead><tr><th>Code</th><th>Name</th><th>Chargeable</th><th>Active</th><th /></tr></thead>
        <tbody>
          {(types.data ?? []).map((w) =>
            editing === w.code ? (
              <tr key={w.code}>
                <td>{w.code}</td>
                <td>
                  <input aria-label="Name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                </td>
                <td>
                  <label className="inline">
                    <input type="checkbox" checked={edit.chargeable} onChange={(e) => setEdit({ ...edit, chargeable: e.target.checked })} />
                    Chargeable
                  </label>
                </td>
                <td>{w.active ? 'Yes' : 'No'}</td>
                <td>
                  <div className="row center">
                    <button
                      className="primary btn-sm"
                      disabled={!edit.name.trim()}
                      onClick={() => void run(async () => {
                        await updateWorkType(w.code, { name: edit.name.trim(), chargeable: edit.chargeable, active: w.active })
                        setEditing(null)
                      })}
                    >Save</button>
                    <button className="btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </td>
              </tr>
            ) : (
              <tr key={w.code} className={w.active ? '' : 'muted'}>
                <td>{w.code}</td>
                <td>{w.name}</td>
                <td>{w.chargeable ? 'Yes' : 'No'}</td>
                <td>{w.active ? 'Yes' : 'No'}</td>
                <td>
                  <div className="row center">
                    <button className="btn-sm" onClick={() => startEdit(w)}>Edit</button>
                    <button
                      className="btn-sm"
                      onClick={() => void run(() => updateWorkType(w.code, { name: w.name, chargeable: w.chargeable, active: !w.active }))}
                    >{w.active ? 'Deactivate' : 'Reactivate'}</button>
                  </div>
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      <h3>Add work type</h3>
      <form className="row" onSubmit={add}>
        <label>Code<input required className="setup-narrow" value={nw.code} onChange={(e) => setNw({ ...nw, code: e.target.value })} /></label>
        <label className="grow">Name<input required value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} /></label>
        <label className="inline">
          <input type="checkbox" checked={nw.chargeable} onChange={(e) => setNw({ ...nw, chargeable: e.target.checked })} />Chargeable
        </label>
        <button className="primary btn-sm">Add</button>
      </form>
    </div>
  )
}
