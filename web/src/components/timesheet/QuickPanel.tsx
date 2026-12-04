import { useMemo, useState } from 'react'
import type { Matter } from '../../lib/db'

/** Recent matters plus a filter over all open matters. Click one to start an entry on it. */
export default function QuickPanel({
  matters, recentIds, onPick,
}: {
  matters: Matter[]
  recentIds: string[]
  onPick: (matterId: string) => void
}) {
  const [q, setQ] = useState('')
  const open = useMemo(() => matters.filter((m) => m.status !== 'closed'), [matters])
  const recent = useMemo(
    () => recentIds.map((id) => matters.find((m) => m.id === id)).filter((m): m is Matter => Boolean(m)),
    [matters, recentIds],
  )
  const needle = q.trim().toLowerCase()
  const found = needle
    ? open
        .filter((m) => `${m.number} ${m.clients?.name ?? ''} ${m.title}`.toLowerCase().includes(needle))
        .slice(0, 40)
    : []

  const item = (m: Matter) => (
    <li key={m.id}>
      <button type="button" className="ts-q" onClick={() => onPick(m.id)} title={`${m.number} ${m.clients?.name ?? ''} – ${m.title}`}>
        <b>{m.number}</b> {m.clients?.name}
        <span className="muted">{m.title}</span>
      </button>
    </li>
  )

  return (
    <aside className="ts-quick">
      <label>
        Find a matter
        <input value={q} placeholder="Number, client or title" onChange={(e) => setQ(e.target.value)} />
      </label>
      {needle ? (
        <>
          <h3>Results</h3>
          <ul>{found.map(item)}</ul>
          {!found.length && <p className="muted">No open matters match.</p>}
        </>
      ) : (
        <>
          <h3>Recent</h3>
          <ul>{recent.map(item)}</ul>
          {!recent.length && <p className="muted">No recent matters yet.</p>}
        </>
      )}
    </aside>
  )
}
