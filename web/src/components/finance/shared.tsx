import { Link } from 'react-router-dom'
import { formatMoney } from '../../lib/logic'
import './finance.css'

export interface Range {
  from: string
  to: string
  asAt: string
  week: string
  bucket: 'week' | 'month'
}

export const Money = ({ v }: { v: number | null | undefined }) => (
  <td className={`num ${v !== null && v !== undefined && v < 0 ? 'neg' : ''}`}>{v === null || v === undefined ? '' : formatMoney(v)}</td>
)
export const Num = ({ v }: { v: string | number | null | undefined }) => <td className="num">{v ?? ''}</td>

export const MatterLink = ({ number }: { number: string }) => <Link to={`/matters/${number}`}>{number}</Link>

/** Share of a target as a plain CSS bar, capped at 100%. */
export function Bar({ value }: { value: number | null }) {
  if (value === null) return null
  return (
    <span className={`fin-bar ${value >= 100 ? 'over' : ''}`} aria-hidden="true">
      <i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </span>
  )
}

export function Stats({ items }: { items: [string, string][] }) {
  return (
    <div className="fin-stats">
      {items.map(([label, value]) => (
        <div key={label}><b>{value}</b><span>{label}</span></div>
      ))}
    </div>
  )
}

export const Empty = ({ cols, loading }: { cols: number; loading: boolean }) => (
  <tr><td colSpan={cols} className="muted">{loading ? 'Loading...' : 'Nothing to show for this period.'}</td></tr>
)
