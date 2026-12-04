import { getRealisationMatters, getRealisationStaff, getWeeklyGrid, getWeeklySummary, pct, ratio, sum } from '../../lib/finance'
import { addDays, formatDate, formatMinutes, formatMoney, weekStart } from '../../lib/logic'
import { ErrorBox, useLoad } from '../common'
import { Empty, MatterLink, Money, Num, Stats, type Range } from './shared'

export function RealisationReport({ range }: { range: Range }) {
  const staff = useLoad(() => getRealisationStaff(range.from, range.to), [range.from, range.to])
  const matters = useLoad(() => getRealisationMatters(range.from, range.to), [range.from, range.to])
  const s = staff.data ?? []
  const m = matters.data ?? []
  return (
    <>
      <div className="panel">
        <div className="fin-actions"><h2>Realisation by fee earner</h2></div>
        <ErrorBox error={staff.error} />
        <table className="fin-table">
          <thead>
            <tr>
              <th>Fee earner</th><th className="num">Recorded</th><th className="num">Billed</th><th className="num">Collected</th>
              <th className="num">Write-downs</th><th className="num">Write-ups</th><th className="num">Realisation</th>
            </tr>
          </thead>
          <tbody>
            {s.map((r) => (
              <tr key={r.staff_id}>
                <td>{r.display_name}</td><Money v={r.recorded} /><Money v={r.billed} /><Money v={r.collected} />
                <Money v={r.write_downs} /><Money v={r.write_ups} /><Num v={pct(r.realisation_pct)} />
              </tr>
            ))}
            {!s.length && <Empty cols={7} loading={staff.loading} />}
            {s.length > 0 && (
              <tr className="total">
                <td>Total</td><Money v={sum(s, (r) => r.recorded)} /><Money v={sum(s, (r) => r.billed)} />
                <Money v={sum(s, (r) => r.collected)} /><Money v={sum(s, (r) => r.write_downs)} />
                <Money v={sum(s, (r) => r.write_ups)} /><Num v={pct(ratio(sum(s, (r) => r.billed), sum(s, (r) => r.recorded)))} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <div className="fin-actions"><h2>Realisation by matter</h2></div>
        <ErrorBox error={matters.error} />
        <table className="fin-table">
          <thead>
            <tr>
              <th>Matter</th><th>Client</th><th>Title</th><th className="num">Recorded</th><th className="num">Billed</th>
              <th className="num">Collected</th><th className="num">Write-downs</th><th className="num">Write-ups</th>
              <th className="num">Realisation</th>
            </tr>
          </thead>
          <tbody>
            {m.map((r) => (
              <tr key={r.matter_id}>
                <td><MatterLink number={r.matter_number} /></td><td>{r.client_name}</td><td>{r.title}</td>
                <Money v={r.recorded} /><Money v={r.billed} /><Money v={r.collected} />
                <Money v={r.write_downs} /><Money v={r.write_ups} /><Num v={pct(r.realisation_pct)} />
              </tr>
            ))}
            {!m.length && <Empty cols={9} loading={matters.loading} />}
            {m.length > 0 && (
              <tr className="total">
                <td colSpan={3}>Total</td><Money v={sum(m, (r) => r.recorded)} /><Money v={sum(m, (r) => r.billed)} />
                <Money v={sum(m, (r) => r.collected)} /><Money v={sum(m, (r) => r.write_downs)} />
                <Money v={sum(m, (r) => r.write_ups)} /><Num v={pct(ratio(sum(m, (r) => r.billed), sum(m, (r) => r.recorded)))} />
              </tr>
            )}
          </tbody>
        </table>
        <p className="fin-note">
          Recorded is the standard value of time billed on posted invoices dated in the range; billed is the amount invoiced for
          that time (ex GST, after write-downs); collected is its share of payments received to date. Write-downs and write-ups
          are adjustments made in the range.
        </p>
      </div>
    </>
  )
}

export function WeeklyReport({ range }: { range: Range }) {
  const monday = weekStart(range.week)
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  const grid = useLoad(() => getWeeklyGrid(monday), [monday])
  const sum1 = useLoad(() => getWeeklySummary(monday), [monday])
  const cells = grid.data ?? []
  const people = [...new Map(cells.map((c) => [c.staff_id, c.display_name]))]
  const mins = (id: string, d: string) => cells.find((c) => c.staff_id === id && c.work_date.slice(0, 10) === d)?.minutes ?? 0
  const w = sum1.data
  const dayTotal = (d: string) => sum(cells.filter((c) => c.work_date.slice(0, 10) === d), (c) => c.minutes)
  return (
    <>
      <div className="panel">
        <div className="fin-actions"><h2>Week of {formatDate(monday)}</h2></div>
        <ErrorBox error={sum1.error} />
        {w && (
          <Stats items={[
            ['Value recorded', formatMoney(w.value_recorded)],
            ['Invoices posted', `${w.invoices_posted} (${formatMoney(w.invoices_total)})`],
            ['Cash received', formatMoney(w.cash_received)],
            ['New matters', String(w.matters_opened)],
            ['Trust in', formatMoney(w.trust_in)],
            ['Trust out', formatMoney(w.trust_out)],
          ]} />
        )}
      </div>
      <div className="panel">
        <h2>Hours by person</h2>
        <ErrorBox error={grid.error} />
        <table className="fin-table">
          <thead>
            <tr>
              <th>Person</th>
              {days.map((d, i) => <th key={d} className="num">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]} {d.slice(8)}</th>)}
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {people.map(([id, name]) => (
              <tr key={id}>
                <td>{name}</td>
                {days.map((d) => <Num key={d} v={mins(id, d) ? formatMinutes(mins(id, d)) : ''} />)}
                <Num v={formatMinutes(sum(cells.filter((c) => c.staff_id === id), (c) => c.minutes))} />
              </tr>
            ))}
            {!people.length && <Empty cols={9} loading={grid.loading} />}
            {people.length > 0 && (
              <tr className="total">
                <td>Total</td>
                {days.map((d) => <Num key={d} v={dayTotal(d) ? formatMinutes(dayTotal(d)) : ''} />)}
                <Num v={formatMinutes(sum(cells, (c) => c.minutes))} />
              </tr>
            )}
          </tbody>
        </table>
        <p className="fin-note">
          Value recorded is billable time on chargeable work types. Trust in and out exclude transfers between matters.
        </p>
      </div>
    </>
  )
}
