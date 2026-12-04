import { useState } from 'react'
import { addMatterTask, deleteMatterTask, listMatterTasks, setTaskDone, type MatterTask } from '../../lib/billing'
import type { Staff } from '../../lib/db'
import { formatDate } from '../../lib/logic'
import { canBill, usePerms } from '../../lib/perms'
import { ErrorBox, errText, useLoad, useStaff } from '../common'
import './billing.css'

/** Billing notes: a to-do list for this matter's next bill (CadenaX kept these as MatterX matter tasks). */
export default function BillingNotes({ matterId, staff }: { matterId: string; staff: Staff[] }) {
  const me = useStaff()
  const perms = usePerms()
  const notes = useLoad(() => listMatterTasks(matterId), [matterId])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const names = new Map(staff.map((s) => [s.id, s.initials]))
  const mayChange = (n: MatterTask) => n.created_by === me.id || canBill(perms, 'prepare')

  const run = async (fn: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await fn()
      await notes.reload()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  const add = () =>
    run(async () => {
      const t = text.trim()
      if (!t) throw new Error('Type the note first')
      await addMatterTask(matterId, t)
      setText('')
    })

  const list = notes.data ?? []
  const open = list.filter((n) => n.status === 'open').length

  return (
    <div className="panel">
      <div className="row center">
        <h2 style={{ margin: 0 }}>Billing notes</h2>
        <span className="muted">{open} open{list.length > open ? `, ${list.length - open} done` : ''}</span>
      </div>
      <ErrorBox error={error ?? notes.error} />
      {list.map((n) => (
        <div key={n.id} className={`bn-row ${n.status === 'done' ? 'done' : ''}`}>
          <input
            type="checkbox" aria-label="Done" title={mayChange(n) ? 'Done' : 'Only the author or someone who can prepare bills can tick this'}
            checked={n.status === 'done'} disabled={busy || !mayChange(n)}
            onChange={(e) => void run(() => setTaskDone(n.id, e.target.checked))}
          />
          <span className="bn-text">{n.description}</span>
          <span className="bn-meta">{names.get(n.created_by) ?? ''} {formatDate(n.created_at)}</span>
          {mayChange(n) && (deleting === n.id ? (
            <>
              <button className="sm danger" disabled={busy} onClick={() => void run(() => deleteMatterTask(n.id)).then(() => setDeleting(null))}>
                Confirm delete
              </button>
              <button className="sm" onClick={() => setDeleting(null)}>Cancel</button>
            </>
          ) : (
            <button className="sm" onClick={() => setDeleting(n.id)}>Delete</button>
          ))}
        </div>
      ))}
      {!list.length && <p className="muted">{notes.loading ? 'Loading…' : 'No billing notes.'}</p>}
      <div className="row" style={{ marginTop: 8 }}>
        <input
          className="grow" value={text} maxLength={500} placeholder="Add a billing note (a to-do for this bill)"
          aria-label="New billing note"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add() }}
        />
        <button disabled={busy || !text.trim()} onClick={() => void add()}>Add</button>
      </div>
    </div>
  )
}
