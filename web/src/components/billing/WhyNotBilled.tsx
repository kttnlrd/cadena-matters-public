import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { whyNotBilled, whyText, type WhyReason } from '../../lib/billing'
import type { Staff } from '../../lib/db'
import { formatDate, formatMinutes, formatMoney } from '../../lib/logic'
import { ErrorBox, useLoad } from '../common'
import './billing.css'

const LABELS: Record<WhyReason, string> = {
  draft: 'Draft, not posted',
  non_billable: 'Non-billable',
  written_off: 'Written off',
  on_invoice: 'On an invoice',
  outside_range: 'Outside the date range',
}

/** "Why didn't this bill?": the matter's time and disbursements that are not in unbilled WIP, and why. */
export default function WhyNotBilled({
  matterId, staff, from: from0, to: to0, onClose,
}: {
  matterId: string
  staff: Staff[]
  from?: string
  to?: string
  onClose: () => void
}) {
  const [from, setFrom] = useState(from0 ?? '')
  const [to, setTo] = useState(to0 ?? '')
  const [only, setOnly] = useState<WhyReason | ''>('')
  const rows = useLoad(() => whyNotBilled(matterId, from || null, to || null), [matterId, from, to])
  const names = new Map(staff.map((s) => [s.id, s.initials]))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const all = rows.data ?? []
  const counts = new Map<WhyReason, number>()
  for (const r of all) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1)
  const shown = only ? all.filter((r) => r.reason === only) : all

  return (
    <aside className="why-drawer" aria-label="Why didn't this bill?">
      <div className="row center">
        <h2 className="grow">Why didn't this bill?</h2>
        <button onClick={onClose}>Close</button>
      </div>
      <p className="muted">
        This matter's time and disbursements that are not in unbilled WIP, and why. With a date range, unbilled WIP outside it
        is listed too (a draft for that range leaves it out).
      </p>
      <div className="row">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {(from || to) && <button onClick={() => { setFrom(''); setTo('') }}>Clear range</button>}
      </div>
      <ErrorBox error={rows.error} />
      <div className="why-summary">
        <button className={only === '' ? 'primary sm' : 'sm'} onClick={() => setOnly('')}>All ({all.length})</button>
        {[...counts.entries()].map(([k, n]) => (
          <button key={k} className={only === k ? 'primary sm' : 'sm'} onClick={() => setOnly(k)}>{LABELS[k]} ({n})</button>
        ))}
      </div>
      <table>
        <thead>
          <tr><th>Date</th><th>Item</th><th className="num">Time</th><th className="num">Value</th><th>Why</th></tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={`${r.kind}:${r.id}`}>
              <td>{formatDate(r.item_date)}</td>
              <td>
                {r.kind === 'time' ? (r.staff_id ? names.get(r.staff_id) ?? '' : '') : 'Disb.'} {r.description}
              </td>
              <td className="num">{r.minutes ? formatMinutes(r.minutes) : ''}</td>
              <td className="num">{formatMoney(r.amount)}</td>
              <td>
                <span className="why-reason">{whyText(r)}</span>
                {r.invoice_id && (
                  <div><Link to={`/billing/invoices/${r.invoice_id}`}>{r.invoice_number ?? 'Open the draft'}</Link></div>
                )}
              </td>
            </tr>
          ))}
          {!shown.length && (
            <tr><td colSpan={5} className="muted">{rows.loading ? 'Loading…' : 'Nothing: every item is in unbilled WIP.'}</td></tr>
          )}
        </tbody>
      </table>
    </aside>
  )
}
