import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { listMatters, type Matter, type Staff } from '../lib/db'

export const StaffContext = createContext<Staff | null>(null)
export function useStaff(): Staff {
  const s = useContext(StaffContext)
  if (!s) throw new Error('No staff in context')
  return s
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function ErrorBox({ error }: { error: string | null }) {
  return error ? <div className="error">{error}</div> : null
}

/** Load data on mount and when deps change; reload() refetches. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps)
  const reload = useCallback(async () => {
    try {
      setError(null)
      setData(await run())
    } catch (e) {
      setError(errText(e))
    } finally {
      setLoading(false)
    }
  }, [run])
  useEffect(() => {
    setLoading(true)
    void reload()
  }, [reload])
  return { data, error, loading, reload, setData }
}

export function MatterSelect({
  value,
  onChange,
  exclude,
  required = true,
  openOnly = true,
}: {
  value: string
  onChange: (id: string) => void
  exclude?: string
  required?: boolean
  openOnly?: boolean
}) {
  const { data } = useLoad<Matter[]>(listMatters, [])
  const list = (data ?? []).filter((m) => m.id !== exclude && (!openOnly || m.status !== 'closed' || m.id === value))
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} required={required}>
      <option value="">Choose matter…</option>
      {list.map((m) => (
        <option key={m.id} value={m.id}>
          {m.number} {m.clients?.name} – {m.title}
        </option>
      ))}
    </select>
  )
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{status.replace('_', ' ')}</span>
}

/** A page tab kept in the URL (?tab=...), so menus and links can open a page on a given tab. */
export function useTabParam<T extends string>(tabs: readonly T[], fallback: T): [T, (t: T) => void] {
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab') as T | null
  const tab = raw && tabs.includes(raw) ? raw : fallback
  return [tab, (t: T) => setParams(t === fallback ? {} : { tab: t }, { replace: true })]
}
