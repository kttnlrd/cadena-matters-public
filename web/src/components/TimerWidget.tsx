import { useCallback, useEffect, useState } from 'react'
import { clearTimer, getTimer, listMatters, saveTimer, type Matter, type TimerRow } from '../lib/db'
import { insertEntry } from '../lib/timesheet'
import { formatClock, roundUpToSix, timerElapsedSeconds, toIsoDate } from '../lib/logic'
import { errText, useStaff } from './common'

export const TIME_CHANGED = 'time-changed'
/** Dispatch after matters are created or changed so the timer's list refreshes. */
export const MATTERS_CHANGED = 'matters-changed'

export default function TimerWidget() {
  const staff = useStaff()
  const [timer, setTimer] = useState<TimerRow | null>(null)
  const [matterId, setMatterId] = useState('')
  const [narration, setNarration] = useState('')
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [matters, setMatters] = useState<Matter[]>([])

  const refreshMatters = useCallback(() => {
    listMatters().then(setMatters).catch((e) => setError(errText(e)))
  }, [])

  useEffect(() => {
    refreshMatters()
    window.addEventListener(MATTERS_CHANGED, refreshMatters)
    return () => window.removeEventListener(MATTERS_CHANGED, refreshMatters)
  }, [refreshMatters])

  useEffect(() => {
    getTimer(staff.id)
      .then((t) => {
        setTimer(t)
        setMatterId(t?.matter_id ?? '')
        setNarration(t?.narration ?? '')
      })
      .catch((e) => setError(errText(e)))
  }, [staff.id])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const running = Boolean(timer?.started_at)
  const elapsed = timer ? timerElapsedSeconds(timer, now) : 0

  async function act(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  const start = () =>
    act(async () => {
      if (!matterId) throw new Error('Choose a matter first')
      const row: TimerRow = {
        staff_id: staff.id,
        matter_id: matterId,
        narration,
        started_at: new Date().toISOString(),
        elapsed_seconds: 0,
      }
      await saveTimer(row)
      setTimer(row)
    })

  const pause = () =>
    act(async () => {
      if (!timer) return
      const row = { ...timer, narration, matter_id: matterId || null, started_at: null, elapsed_seconds: timerElapsedSeconds(timer) }
      await saveTimer(row)
      setTimer(row)
    })

  const resume = () =>
    act(async () => {
      if (!timer) return
      const row = { ...timer, narration, matter_id: matterId || null, started_at: new Date().toISOString() }
      await saveTimer(row)
      setTimer(row)
    })

  const stop = () =>
    act(async () => {
      if (!timer) return
      if (!matterId) throw new Error('Choose a matter before stopping')
      await insertEntry(staff.id, {
        matter_id: matterId,
        work_type: null,
        work_date: toIsoDate(new Date()),
        minutes: roundUpToSix(timerElapsedSeconds(timer)),
        narration,
        billable: true,
      })
      await clearTimer(staff.id)
      setTimer(null)
      setMatterId('')
      setNarration('')
      window.dispatchEvent(new Event(TIME_CHANGED))
    })

  const saveFields = () => {
    if (!timer) return
    const row = { ...timer, narration, matter_id: matterId || null }
    void saveTimer(row).catch((e) => setError(errText(e)))
    setTimer(row)
  }

  const changeMatter = (id: string) => {
    setMatterId(id)
    if (!timer) return
    const row = { ...timer, narration, matter_id: id || null }
    void saveTimer(row).catch((e) => setError(errText(e)))
    setTimer(row)
  }

  return (
    <div className="timer" title={error ?? undefined}>
      <select
        aria-label="Matter"
        value={matterId}
        onChange={(e) => changeMatter(e.target.value)}
        onFocus={refreshMatters}
        onMouseDown={refreshMatters}
      >
        <option value="">Choose matter…</option>
        {matters
          .filter((m) => m.status !== 'closed' || m.id === matterId)
          .map((m) => (
            <option key={m.id} value={m.id}>{m.number} {m.clients?.name} – {m.title}</option>
          ))}
      </select>
      <input
        aria-label="Narration"
        placeholder="Narration"
        value={narration}
        onChange={(e) => setNarration(e.target.value)}
        onBlur={saveFields}
      />
      <span className="clock">{formatClock(elapsed)}</span>
      {!timer && <button className="primary" disabled={busy} onClick={start}>Start</button>}
      {timer && running && <button disabled={busy} onClick={pause}>Pause</button>}
      {timer && !running && <button disabled={busy} onClick={resume}>Resume</button>}
      {timer && <button disabled={busy} onClick={stop}>Stop</button>}
      {error && <span className="bad">{error}</span>}
    </div>
  )
}
