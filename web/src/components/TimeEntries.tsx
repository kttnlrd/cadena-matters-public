import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { deleteTimeEntry, postTimeEntries, type TimeEntry } from '../lib/db'
import { insertEntry, listWorkTypes, patchEntry, type EntryInput, type WorkType } from '../lib/timesheet'
import { formatDate, formatMinutes, formatMoney, parseMinutes, toIsoDate } from '../lib/logic'
import { ErrorBox, MatterSelect, StatusBadge, errText, useLoad } from './common'
import { TIME_CHANGED } from './TimerWidget'

export function useTimeChanged(reload: () => void) {
  useEffect(() => {
    const h = () => reload()
    window.addEventListener(TIME_CHANGED, h)
    return () => window.removeEventListener(TIME_CHANGED, h)
  }, [reload])
}

function WorkTypeSelect({
  value, onChange, types,
}: {
  value: string
  onChange: (code: string) => void
  types: WorkType[]
}) {
  return (
    <label>
      Work type
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {types.map((w) => <option key={w.code} value={w.code}>{w.name}</option>)}
      </select>
    </label>
  )
}

export function AddTimeForm({
  staffId, matterId, onAdded,
}: {
  staffId: string
  matterId?: string
  onAdded: () => void
}) {
  const [date, setDate] = useState(toIsoDate(new Date()))
  const [matter, setMatter] = useState(matterId ?? '')
  const [time, setTime] = useState('')
  const [narration, setNarration] = useState('')
  const [billable, setBillable] = useState(true)
  const [workType, setWorkType] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const types = useLoad(listWorkTypes, []).data ?? []

  function chooseWorkType(code: string) {
    setWorkType(code)
    const wt = types.find((w) => w.code === code)
    if (wt) setBillable(wt.chargeable)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const minutes = parseMinutes(time)
    if (!minutes) return setError('Time not understood. Use 1:30, 90 or 1.5h.')
    setBusy(true)
    try {
      await insertEntry(staffId, { matter_id: matter, work_date: date, minutes, narration, billable, work_type: workType || null })
      setTime('')
      setNarration('')
      onAdded()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <div className="row">
        <label>Date<input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
        {!matterId && <label className="grow">Matter<MatterSelect value={matter} onChange={setMatter} /></label>}
        <label>Time<input required style={{ width: 80 }} placeholder="1:30" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label className="grow">
          Narration
          <input required value={narration} onChange={(e) => setNarration(e.target.value)} />
        </label>
        <WorkTypeSelect value={workType} onChange={chooseWorkType} types={types} />
        <label className="inline"><input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} />Billable</label>
        <button className="primary" disabled={busy}>Add</button>
      </div>
      <ErrorBox error={error} />
    </form>
  )
}

export function TimeList({
  entries, showMatter, showStaff, groupByDay, onChanged,
}: {
  entries: TimeEntry[]
  showMatter?: boolean
  showStaff?: boolean
  groupByDay?: boolean
  onChanged: () => void
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const types = useLoad(listWorkTypes, []).data ?? []

  const drafts = entries.filter((e) => e.status === 'draft')
  const toggle = (id: string) => {
    const n = new Set(selected)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setSelected(n)
  }
  const ids = [...selected].filter((id) => drafts.some((d) => d.id === id))

  async function run(fn: () => Promise<void>) {
    setError(null)
    try {
      await fn()
      setSelected(new Set())
      setEditing(null)
      setConfirmDel(null)
      onChanged()
    } catch (e) {
      setError(errText(e))
    }
  }

  const total = 7 + (showMatter ? 1 : 0) + (showStaff ? 1 : 0)
  const totalMins = entries.reduce((s, e) => s + e.minutes, 0)
  const totalAmt = entries.reduce((s, e) => s + e.amount, 0)

  const days = groupByDay ? [...new Set(entries.map((e) => e.work_date))] : [null]

  return (
    <div className="panel">
      <div className="row center" style={{ marginBottom: 8 }}>
        <button
          className="primary"
          disabled={!ids.length}
          onClick={() => void run(() => postTimeEntries(ids))}
        >
          Post selected ({ids.length})
        </button>
        <button
          disabled={selected.size === drafts.length || !drafts.length}
          onClick={() => setSelected(new Set(drafts.map((d) => d.id)))}
        >
          Select all drafts
        </button>
      </div>
      <ErrorBox error={error} />
      <table>
        <thead>
          <tr>
            <th />
            <th>Date</th>
            {showMatter && <th>Matter</th>}
            {showStaff && <th>By</th>}
            <th>Narration</th>
            <th className="num">Time</th>
            <th className="num">Amount</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {days.map((day) => {
            const rows = day ? entries.filter((e) => e.work_date === day) : entries
            return (
              <Fragment key={day ?? 'all'}>
                {day && (
                  <tr>
                    <th colSpan={total - 4}>{formatDate(day)}</th>
                    <th className="num">{formatMinutes(rows.reduce((s, e) => s + e.minutes, 0))}</th>
                    <th className="num">{formatMoney(rows.reduce((s, e) => s + e.amount, 0))}</th>
                    <th colSpan={2} />
                  </tr>
                )}
                {rows.map((e) =>
                  editing === e.id ? (
                    <EditRow
                      key={e.id}
                      entry={e}
                      cols={total}
                      types={types}
                      onCancel={() => setEditing(null)}
                      onSave={(patch) => void run(() => patchEntry(e.id, patch))}
                    />
                  ) : (
                    <tr key={e.id}>
                      <td>
                        {e.status === 'draft' && (
                          <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggle(e.id)} />
                        )}
                      </td>
                      <td>{formatDate(e.work_date)}</td>
                      {showMatter && (
                        <td>{e.matters ? <Link to={`/matters/${e.matters.number}`}>{e.matters.number}</Link> : ''}</td>
                      )}
                      {showStaff && <td>{e.staff?.initials}</td>}
                      <td>{e.narration}{wtOf(e) && <span className="muted"> [{types.find((w) => w.code === wtOf(e))?.name ?? wtOf(e)}]</span>}{!e.billable && <span className="muted"> (non-billable)</span>}</td>
                      <td className="num">{formatMinutes(e.minutes)}</td>
                      <td className="num">{formatMoney(e.amount)}</td>
                      <td><StatusBadge status={e.status} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {e.status === 'draft' && (
                          <>
                            <button className="link" onClick={() => setEditing(e.id)}>Edit</button>{' '}
                            {confirmDel === e.id ? (
                              <>
                                <span className="bad">Delete?</span>{' '}
                                <button className="link bad" onClick={() => void run(() => deleteTimeEntry(e.id))}>Yes</button>{' '}
                                <button className="link" onClick={() => setConfirmDel(null)}>No</button>
                              </>
                            ) : (
                              <button className="link bad" onClick={() => setConfirmDel(e.id)}>Delete</button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ),
                )}
              </Fragment>
            )
          })}
          {!entries.length && <tr><td colSpan={total} className="muted">No time entries.</td></tr>}
          {entries.length > 0 && (
            <tr className="total">
              <td colSpan={total - 4}>Total</td>
              <td className="num">{formatMinutes(totalMins)}</td>
              <td className="num">{formatMoney(totalAmt)}</td>
              <td colSpan={2} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

const wtOf = (e: TimeEntry) => (e as { work_type?: string | null }).work_type ?? ''

export function EditRow({
  entry, cols, types, onSave, onCancel,
}: {
  entry: TimeEntry
  cols: number
  types: WorkType[]
  onSave: (p: EntryInput) => void
  onCancel: () => void
}) {
  const [date, setDate] = useState(entry.work_date)
  const [time, setTime] = useState(formatMinutes(entry.minutes))
  const [narration, setNarration] = useState(entry.narration)
  const [billable, setBillable] = useState(entry.billable)
  const [workType, setWorkType] = useState(wtOf(entry))
  const [error, setError] = useState<string | null>(null)

  function save() {
    const minutes = parseMinutes(time)
    if (!minutes) return setError('Time not understood')
    onSave({ matter_id: entry.matter_id, work_date: date, minutes, narration, billable, work_type: workType || null })
  }

  return (
    <tr>
      <td colSpan={cols}>
        <div className="row">
          <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label>Time<input style={{ width: 80 }} value={time} onChange={(e) => setTime(e.target.value)} /></label>
          <label className="grow">Narration<input value={narration} onChange={(e) => setNarration(e.target.value)} /></label>
          <WorkTypeSelect value={workType} onChange={setWorkType} types={types} />
          <label className="inline"><input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} />Billable</label>
          <button className="primary" onClick={save}>Save</button>
          <button onClick={onCancel}>Cancel</button>
        </div>
        <ErrorBox error={error} />
      </td>
    </tr>
  )
}
