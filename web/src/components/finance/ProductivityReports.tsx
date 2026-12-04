import { getBillingTarget, getFeeEarners, getProductivity, getWorkTypes, pct, ratio, sum } from '../../lib/finance'
import { formatDate, formatMinutes } from '../../lib/logic'
import { ErrorBox, useLoad } from '../common'
import { Bar, Empty, Money, Num, Stats, type Range } from './shared'

const hours = (mins: number) => formatMinutes(mins)
const hoursDec = (h: number) => h.toFixed(1)

export function ProductivityReport({ range }: { range: Range }) {
  const rows = useLoad(() => getProductivity(range.from, range.to, range.bucket), [range.from, range.to, range.bucket])
  const types = useLoad(() => getWorkTypes(range.from, range.to), [range.from, range.to])
  const d = rows.data ?? []
  const cap = sum(d, (r) => r.capacity_hours)
  const ch = sum(d, (r) => r.chargeable_minutes)
  return (
    <>
      <div className="panel">
        <div className="fin-actions"><h2>Firm productivity by {range.bucket}</h2></div>
        <ErrorBox error={rows.error} />
        <Stats items={[
          ['Chargeable hours', hours(ch)],
          ['Capacity hours', hoursDec(cap)],
          ['Utilisation', pct(ratio(ch / 60, cap))],
        ]} />
        <table className="fin-table">
          <thead>
            <tr>
              <th>Period</th><th className="num">Chargeable h</th><th className="num">Non-chargeable h</th>
              <th className="num">Capacity h</th><th className="num">Utilisation</th>
              <th className="num">Value recorded</th><th className="num">Billed (fees)</th><th className="num">Collected</th>
            </tr>
          </thead>
          <tbody>
            {d.map((r) => (
              <tr key={r.period_from}>
                <td>{formatDate(r.period_from)} to {formatDate(r.period_to)}</td>
                <Num v={hours(r.chargeable_minutes)} /><Num v={hours(r.nonchargeable_minutes)} />
                <Num v={hoursDec(r.capacity_hours)} />
                <Num v={pct(ratio(r.chargeable_minutes / 60, r.capacity_hours))} />
                <Money v={r.recorded_value} /><Money v={r.billed} /><Money v={r.collected} />
              </tr>
            ))}
            {!d.length && <Empty cols={8} loading={rows.loading} />}
            {d.length > 0 && (
              <tr className="total">
                <td>Total</td>
                <Num v={hours(ch)} /><Num v={hours(sum(d, (r) => r.nonchargeable_minutes))} />
                <Num v={hoursDec(cap)} /><Num v={pct(ratio(ch / 60, cap))} />
                <Money v={sum(d, (r) => r.recorded_value)} /><Money v={sum(d, (r) => r.billed)} />
                <Money v={sum(d, (r) => r.collected)} />
              </tr>
            )}
          </tbody>
        </table>
        <p className="fin-note">
          Chargeable time is billable time on a chargeable work type. Capacity is working days (Monday to Friday, less leave)
          times each fee earner's target hours per day. Billed is fees on posted invoices by invoice date.
        </p>
      </div>
      <div className="panel">
        <h2>Hours by work type</h2>
        <ErrorBox error={types.error} />
        <table className="fin-table">
          <thead><tr><th>Work type</th><th>Chargeable</th><th className="num">Hours</th><th className="num">Value recorded</th></tr></thead>
          <tbody>
            {(types.data ?? []).map((t) => (
              <tr key={t.work_type}>
                <td>{t.name}</td><td>{t.chargeable ? 'Yes' : 'No'}</td><Num v={hours(t.minutes)} /><Money v={t.value} />
              </tr>
            ))}
            {!(types.data ?? []).length && <Empty cols={4} loading={types.loading} />}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function FeeEarnersReport({ range }: { range: Range }) {
  const rows = useLoad(() => getFeeEarners(range.from, range.to), [range.from, range.to])
  const d = rows.data ?? []
  const ch = sum(d, (r) => r.chargeable_minutes)
  const th = sum(d, (r) => r.target_hours)
  const rec = sum(d, (r) => r.billed_recorded)
  const bil = sum(d, (r) => r.billed_value)
  return (
    <div className="panel">
      <div className="fin-actions"><h2>Fee earners</h2></div>
      <ErrorBox error={rows.error} />
      <table className="fin-table">
        <thead>
          <tr>
            <th>Fee earner</th><th className="num">Working days</th><th className="num">Target h</th>
            <th className="num">Chargeable h</th><th className="num">Non-chargeable h</th><th className="num">Utilisation</th>
            <th className="num">Value recorded</th><th className="num">Value billed</th><th className="num">Realisation</th>
          </tr>
        </thead>
        <tbody>
          {d.map((r) => (
            <tr key={r.staff_id}>
              <td>{r.display_name}</td><Num v={r.working_days} /><Num v={hoursDec(r.target_hours)} />
              <Num v={hours(r.chargeable_minutes)} /><Num v={hours(r.nonchargeable_minutes)} />
              <td className="num"><Bar value={r.utilisation_pct} />{pct(r.utilisation_pct)}</td>
              <Money v={r.recorded_value} /><Money v={r.billed_value} /><Num v={pct(r.realisation_pct)} />
            </tr>
          ))}
          {!d.length && <Empty cols={9} loading={rows.loading} />}
          {d.length > 0 && (
            <tr className="total">
              <td>Total</td><Num v={''} /><Num v={hoursDec(th)} /><Num v={hours(ch)} />
              <Num v={hours(sum(d, (r) => r.nonchargeable_minutes))} /><Num v={pct(ratio(ch / 60, th))} />
              <Money v={sum(d, (r) => r.recorded_value)} /><Money v={bil} /><Num v={pct(ratio(bil, rec))} />
            </tr>
          )}
        </tbody>
      </table>
      <p className="fin-note">
        Utilisation is chargeable hours over target hours (working days less leave, times target hours per day).
        Value billed is the invoiced amount for time on posted invoices dated in the range, net of write-downs;
        realisation is that amount over the recorded value of the same time.
      </p>
    </div>
  )
}

export function BillingTargetReport({ range }: { range: Range }) {
  const rows = useLoad(() => getBillingTarget(range.asAt), [range.asAt])
  const d = rows.data ?? []
  const fy = d[0]
  return (
    <div className="panel">
      <div className="fin-actions">
        <h2>Billing target{fy ? `, financial year ${formatDate(fy.fy_start)} to ${formatDate(fy.fy_end)}` : ''}</h2>
      </div>
      <ErrorBox error={rows.error} />
      <table className="fin-table">
        <thead>
          <tr>
            <th>Fee earner</th><th className="num">Annual target</th><th className="num">Target to date</th>
            <th className="num">Billed to date</th><th className="num">Over / (under)</th><th className="num">% of target to date</th>
          </tr>
        </thead>
        <tbody>
          {d.map((r) => (
            <tr key={`${r.row_kind}${r.staff_id ?? ''}`} className={r.row_kind === 'firm' ? 'total' : ''}>
              <td>{r.display_name}</td>
              {r.row_kind === 'unattributed' ? <td /> : <Money v={r.annual_target} />}
              {r.row_kind === 'unattributed' ? <td /> : <Money v={r.pro_rata_target} />}
              <Money v={r.billed_ytd} />
              {r.row_kind === 'unattributed' ? <td /> : <Money v={r.variance} />}
              <td className="num"><Bar value={r.pct_of_target} />{pct(r.pct_of_target)}</td>
            </tr>
          ))}
          {!d.length && <Empty cols={6} loading={rows.loading} />}
        </tbody>
      </table>
      <p className="fin-note">
        Targets are pro rata by calendar days from 1 July to the as-at date. Billed is fees on posted invoices by invoice date;
        time is credited to the fee earner who recorded it, and fixed fees appear under unattributed.
      </p>
    </div>
  )
}
