import { useState } from 'react'
import { fyStart, monthRange } from '../lib/finance'
import { toIsoDate, weekStart } from '../lib/logic'
import { RealisationReport, WeeklyReport } from '../components/finance/PerformanceReports'
import {
  BillingTargetReport, FeeEarnersReport, ProductivityReport,
} from '../components/finance/ProductivityReports'
import { DebtorsReport, InvoicesReceiptsReport, WipTrustReport } from '../components/finance/ReceivablesReports'
import type { Range } from '../components/finance/shared'
import { useTabParam } from '../components/common'
import '../components/finance/finance.css'

type Tab = 'productivity' | 'earners' | 'target' | 'debtors' | 'wip' | 'realisation' | 'invoices' | 'weekly'
type Control = 'range' | 'asAt' | 'bucket' | 'week'

const TABS: { id: Tab; label: string; controls: Control[] }[] = [
  { id: 'productivity', label: 'Firm productivity', controls: ['range', 'bucket'] },
  { id: 'earners', label: 'Fee earners', controls: ['range'] },
  { id: 'target', label: 'Billing target', controls: ['asAt'] },
  { id: 'debtors', label: 'Debtors', controls: ['asAt'] },
  { id: 'wip', label: 'WIP and trust', controls: [] },
  { id: 'realisation', label: 'Realisation', controls: ['range'] },
  { id: 'invoices', label: 'Invoices and receipts', controls: ['range'] },
  { id: 'weekly', label: 'Weekly', controls: ['week'] },
]

export default function Finance() {
  const today = toIsoDate(new Date())
  const [tab, setTab] = useTabParam<Tab>(TABS.map((t) => t.id), 'productivity')
  const [range, setRange] = useState<Range>(() => ({
    ...monthRange(today), asAt: today, week: weekStart(today), bucket: 'week',
  }))
  const set = (patch: Partial<Range>) => setRange((r) => ({ ...r, ...patch }))
  const controls = TABS.find((t) => t.id === tab)!.controls

  return (
    <>
      <h1>Finance</h1>
      <div className="fin-tabs" role="tablist" aria-label="Finance reports">
        {TABS.map((t) => (
          <button
            key={t.id} type="button" role="tab" aria-selected={tab === t.id}
            className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="fin-controls">
        {controls.includes('range') && (
          <>
            <label>From<input type="date" value={range.from} onChange={(e) => e.target.value && set({ from: e.target.value })} /></label>
            <label>To<input type="date" value={range.to} onChange={(e) => e.target.value && set({ to: e.target.value })} /></label>
            <button type="button" onClick={() => set(monthRange(today))}>This month</button>
            <button type="button" onClick={() => set({ from: fyStart(today), to: today })}>Financial year to date</button>
          </>
        )}
        {controls.includes('bucket') && (
          <label>
            Group by
            <select value={range.bucket} onChange={(e) => set({ bucket: e.target.value as Range['bucket'] })}>
              <option value="week">Week</option>
              <option value="month">Month</option>
            </select>
          </label>
        )}
        {controls.includes('asAt') && (
          <>
            <label>As at<input type="date" value={range.asAt} onChange={(e) => e.target.value && set({ asAt: e.target.value })} /></label>
            <button type="button" onClick={() => set({ asAt: today })}>Today</button>
          </>
        )}
        {controls.includes('week') && (
          <>
            <label>
              Week containing
              <input type="date" value={range.week} onChange={(e) => e.target.value && set({ week: weekStart(e.target.value) })} />
            </label>
            <button type="button" onClick={() => set({ week: weekStart(today) })}>This week</button>
          </>
        )}
      </div>

      {tab === 'productivity' && <ProductivityReport range={range} />}
      {tab === 'earners' && <FeeEarnersReport range={range} />}
      {tab === 'target' && <BillingTargetReport range={range} />}
      {tab === 'debtors' && <DebtorsReport range={range} />}
      {tab === 'wip' && <WipTrustReport />}
      {tab === 'realisation' && <RealisationReport range={range} />}
      {tab === 'invoices' && <InvoicesReceiptsReport range={range} />}
      {tab === 'weekly' && <WeeklyReport range={range} />}
    </>
  )
}
