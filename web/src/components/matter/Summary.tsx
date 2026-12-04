import type { ReactNode } from 'react'
import type { Matter } from '../../lib/db'
import { formatDate, formatMinutes, formatMoney } from '../../lib/logic'
import { estimateUse, getTimeBreakdown, listWorkTypeOptions, type MatterTiles, type TimeBreakdownRow } from '../../lib/matter'
import { listAllStaff } from '../../lib/setup'
import { ErrorBox, useLoad } from '../common'
import './matter.css'

function Tile({ label, value, sub, cls }: { label: string; value: ReactNode; sub?: ReactNode; cls?: string }) {
  return (
    <div className={`m-tile ${cls ?? ''}`}>
      <span className="m-tile-k">{label}</span>
      <b>{value}</b>
      {sub && <span className="m-tile-s">{sub}</span>}
    </div>
  )
}

/** CadenaX's money tiles. Shows placeholders while loading. */
export function Tiles({ matter: m, t }: { matter: Matter; t: MatterTiles | null }) {
  const wait = '…'
  if (!t) {
    return (
      <div className="m-tiles">
        {['Unbilled WIP', 'Time not yet posted', 'Invoiced', 'Paid', 'Outstanding', 'Trust held'].map((k) => (
          <Tile key={k} label={k} value={wait} />
        ))}
      </div>
    )
  }
  const est = estimateUse(m.estimate_amount, t.wipNet, t.billedFees)
  const canApply = t.outstanding > 0 && t.trustHeld > 0 ? Math.min(t.outstanding, t.trustHeld) : 0
  return (
    <div className="m-tiles">
      <Tile
        label="Unbilled WIP"
        value={formatMoney(t.wipNet)}
        sub={t.draftInvoices ? `${t.draftInvoices} draft invoice${t.draftInvoices > 1 ? 's' : ''}` : 'posted, ex GST'}
      />
      <Tile
        label="Time not yet posted"
        value={formatMoney(t.unpostedAmount)}
        sub={`${formatMinutes(t.unpostedMinutes)} h in draft`}
      />
      {est && (
        <Tile
          label="Estimate used"
          cls={est.level ? `lvl-${est.level}` : ''}
          value={
            <>
              {est.pct.toFixed(0)}%
              {est.level && <span className={`m-chip ${est.level}`}>{est.level === 'red' ? 'over' : `${est.level === 'orange' ? 90 : 75}%`}</span>}
            </>
          }
          sub={`${formatMoney(est.used)} of ${formatMoney(m.estimate_amount)}, ${est.left >= 0 ? `${formatMoney(est.left)} left` : `${formatMoney(-est.left)} over`}`}
        />
      )}
      <Tile label="Invoiced" value={formatMoney(t.invoiced)} sub={t.lastInvoiceDate ? `last ${formatDate(t.lastInvoiceDate)}` : 'inc GST'} />
      <Tile label="Paid" value={formatMoney(t.paid)} />
      <Tile
        label="Outstanding"
        cls={t.oldestOverdueDays > 0 ? 'lvl-red' : ''}
        value={formatMoney(t.outstanding)}
        sub={t.oldestOverdueDays > 0 ? `oldest ${t.oldestOverdueDays} days overdue` : undefined}
      />
      <Tile label="Trust held" value={formatMoney(t.trustHeld)} sub={canApply ? `${formatMoney(canApply)} could be applied` : undefined} />
    </div>
  )
}

function Breakdown({ title, rows, label }: { title: string; rows: TimeBreakdownRow[]; label: (k: string) => string }) {
  const tot = rows.reduce(
    (a, r) => ({
      ma: a.ma + r.minutesAll, va: a.va + r.valueAll, mu: a.mu + r.minutesUnbilled, vu: a.vu + r.valueUnbilled,
    }),
    { ma: 0, va: 0, mu: 0, vu: 0 },
  )
  return (
    <div>
      <h3>{title}</h3>
      <table>
        <thead>
          <tr>
            <th />
            <th className="num">Hours (all)</th><th className="num">Value (all)</th>
            <th className="num">Hours (unbilled)</th><th className="num">Value (unbilled)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{label(r.key)}</td>
              <td className="num">{formatMinutes(r.minutesAll)}</td>
              <td className="num">{formatMoney(r.valueAll)}</td>
              <td className="num">{formatMinutes(r.minutesUnbilled)}</td>
              <td className="num">{formatMoney(r.valueUnbilled)}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={5} className="muted">No time recorded.</td></tr>}
          {rows.length > 1 && (
            <tr className="total">
              <td>Total</td>
              <td className="num">{formatMinutes(tot.ma)}</td>
              <td className="num">{formatMoney(tot.va)}</td>
              <td className="num">{formatMinutes(tot.mu)}</td>
              <td className="num">{formatMoney(tot.vu)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

export function TimeBreakdown({ matterId, tick }: { matterId: string; tick: number }) {
  const data = useLoad(() => getTimeBreakdown(matterId), [matterId, tick])
  const staff = useLoad(listAllStaff, [])
  const types = useLoad(listWorkTypeOptions, [])
  const sName = (id: string) => staff.data?.find((x) => x.id === id)?.display_name ?? 'Unknown'
  const wName = (c: string) => (c ? (types.data?.find((x) => x.code === c)?.name ?? c) : 'Not set')
  return (
    <>
      <ErrorBox error={data.error} />
      <div className="m-two">
        <Breakdown title="By person" rows={data.data?.byStaff ?? []} label={sName} />
        <Breakdown title="By work type" rows={data.data?.byWorkType ?? []} label={wName} />
      </div>
    </>
  )
}
