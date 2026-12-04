import { useState, type FormEvent } from 'react'
import { deleteTimeEntry, postTimeEntries, type Matter } from '../../lib/db'
import { formatMinutes, parseMinutes } from '../../lib/logic'
import { insertEntry, patchEntry, type TsEntry, type WorkType } from '../../lib/timesheet'
import { ErrorBox, StatusBadge, errText } from '../common'

export interface EntryTarget {
  entry?: TsEntry
  date: string
  matterId?: string
  /** Length dragged out on the grid. */
  minutes?: number
}

/** Add / edit / view one time entry. Posted entries are read-only (the database refuses changes). */
export default function EntryForm({
  target, staffId, matters, workTypes, onDone, onCancel,
}: {
  target: EntryTarget
  staffId: string
  matters: Matter[]
  workTypes: WorkType[]
  onDone: () => void
  onCancel: () => void
}) {
  const e = target.entry
  const readOnly = e ? e.status !== 'draft' : false
  const [date, setDate] = useState(e?.work_date ?? target.date)
  const [matter, setMatter] = useState(e?.matter_id ?? target.matterId ?? '')
  const [time, setTime] = useState(e ? formatMinutes(e.minutes) : target.minutes ? formatMinutes(target.minutes) : '')
  const [narration, setNarration] = useState(e?.narration ?? '')
  const [billable, setBillable] = useState(e?.billable ?? true)
  const [workType, setWorkType] = useState(e?.work_type ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const openMatters = matters.filter((m) => m.status !== 'closed' || m.id === matter)

  function chooseWorkType(code: string) {
    setWorkType(code)
    const wt = workTypes.find((w) => w.code === code)
    if (wt) setBillable(wt.chargeable)
  }

  async function run(post: boolean) {
    setError(null)
    const minutes = parseMinutes(time)
    if (!matter) return setError('Choose a matter.')
    if (!minutes) return setError('Time not understood. Use 1:30, 90 or 1.5h.')
    if (!narration.trim()) return setError('Enter a narration.')
    setBusy(true)
    try {
      const input = { matter_id: matter, work_date: date, minutes, narration, billable, work_type: workType || null }
      if (e) {
        await patchEntry(e.id, input)
        if (post) await postTimeEntries([e.id])
      } else {
        const id = await insertEntry(staffId, input)
        if (post) await postTimeEntries([id])
      }
      onDone()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!e) return
    setBusy(true)
    setError(null)
    try {
      await deleteTimeEntry(e.id)
      onDone()
    } catch (err) {
      setError(errText(err))
      setBusy(false)
    }
  }

  function submit(ev: FormEvent) {
    ev.preventDefault()
    if (!readOnly) void run(false)
  }

  return (
    <form className="panel ts-form" onSubmit={submit}>
      <div className="row">
        <label>Date<input type="date" required disabled={readOnly} value={date} onChange={(x) => setDate(x.target.value)} /></label>
        <label className="grow">
          Matter
          <select required disabled={readOnly} value={matter} onChange={(x) => setMatter(x.target.value)}>
            <option value="">Choose matter…</option>
            {openMatters.map((m) => (
              <option key={m.id} value={m.id}>{m.number} {m.clients?.name} – {m.title}</option>
            ))}
          </select>
        </label>
        <label>
          Duration
          <input required disabled={readOnly} style={{ width: 80 }} placeholder="1:30" value={time} onChange={(x) => setTime(x.target.value)} />
        </label>
        <label>
          Work type
          <select disabled={readOnly} value={workType} onChange={(x) => chooseWorkType(x.target.value)}>
            <option value="">None</option>
            {workTypes.map((w) => <option key={w.code} value={w.code}>{w.name}</option>)}
          </select>
        </label>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="grow">
          Narration
          <input required disabled={readOnly} value={narration} onChange={(x) => setNarration(x.target.value)} />
        </label>
        <label className="inline">
          <input type="checkbox" disabled={readOnly} checked={billable} onChange={(x) => setBillable(x.target.checked)} />
          Billable
        </label>
        {e && <StatusBadge status={e.status} />}
      </div>
      <ErrorBox error={error} />
      <div className="row center" style={{ marginTop: 8 }}>
        {!readOnly && <button className="primary" disabled={busy}>{e ? 'Save' : 'Add draft'}</button>}
        {!readOnly && <button type="button" disabled={busy} onClick={() => void run(true)}>{e ? 'Save and post' : 'Add and post'}</button>}
        {!readOnly && e && !confirmDelete && (
          <button type="button" className="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete</button>
        )}
        {!readOnly && e && confirmDelete && (
          <>
            <span className="bad">Delete this draft entry?</span>
            <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>Yes, delete</button>
            <button type="button" onClick={() => setConfirmDelete(false)}>Keep</button>
          </>
        )}
        <button type="button" onClick={onCancel}>{readOnly ? 'Close' : 'Cancel'}</button>
        {readOnly && <span className="muted">Posted time cannot be changed.</span>}
      </div>
    </form>
  )
}
