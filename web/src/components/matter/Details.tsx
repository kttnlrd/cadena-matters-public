import { useEffect, useState, type FormEvent } from 'react'
import { listStaff, updateMatter, type BillingBasis, type MatterStatus, type Staff } from '../../lib/db'
import { formatDate, formatMoney, parseAmount, toIsoDate } from '../../lib/logic'
import { listWorkTypeOptions, setMatterWorkType, type MatterSummary, type MatterWithType } from '../../lib/matter'
import { ErrorBox, errText, useLoad } from '../common'
import './matter.css'

export function closeBlockers(s: MatterSummary | null): string[] {
  if (!s) return []
  const out: string[] = []
  if (Math.abs(s.trustBalance) > 0.004) out.push(`trust balance is ${formatMoney(s.trustBalance)}, not nil`)
  if (s.wipNet > 0.004) out.push(`there is ${formatMoney(s.wipNet)} of unbilled WIP`)
  if (s.draftInvoices > 0) out.push(`${s.draftInvoices} draft invoice${s.draftInvoices > 1 ? 's' : ''} not yet posted or deleted`)
  if (s.draftTime > 0) out.push(`${formatMoney(s.draftTime)} of time is still a draft (not posted)`)
  return out
}

export default function Details({ matter: m, summary, onSaved }: {
  matter: MatterWithType
  summary: MatterSummary | null
  onSaved: () => void
}) {
  const staff = useLoad<Staff[]>(listStaff, [])
  const types = useLoad(listWorkTypeOptions, [])
  const init = () => ({
    title: m.title,
    status: m.status as MatterStatus,
    closed_on: m.closed_on ?? '',
    responsible_id: m.responsible_id ?? '',
    billing_basis: m.billing_basis as BillingBasis,
    fee: m.fee_amount?.toString() ?? '',
    estimate: m.estimate_amount?.toString() ?? '',
    work_type: m.work_type ?? '',
  })
  const [f, setF] = useState(init)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => setF(init()), [m]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setSaved(false)
    setF({ ...f, [k]: e.target.value })
  }
  const blockers = f.status === 'closed' ? closeBlockers(summary) : []

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const fee = f.fee ? parseAmount(f.fee) : null
    const estimate = f.estimate ? parseAmount(f.estimate) : null
    if (f.fee && fee === null) return setError('Fee is not a valid amount')
    if (f.estimate && estimate === null) return setError('Estimate is not a valid amount')
    if (f.billing_basis !== 'hourly' && fee === null) return setError('A fixed or capped matter needs a fee amount')
    if (f.status === 'closed' && !f.closed_on) return setError('A closed matter needs a closed date')
    try {
      await updateMatter(m.id, {
        title: f.title,
        status: f.status,
        closed_on: f.status === 'closed' ? f.closed_on : null,
        responsible_id: f.responsible_id || null,
        billing_basis: f.billing_basis,
        fee_amount: fee,
        estimate_amount: estimate,
      })
      if ((f.work_type || null) !== (m.work_type ?? null)) await setMatterWorkType(m.id, f.work_type || null)
      setSaved(true)
      onSaved()
    } catch (err) {
      setError(errText(err))
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <div className="grid2">
        <label>Title<input required value={f.title} onChange={set('title')} /></label>
        <label>
          Status
          <select value={f.status} onChange={(e) => {
            const status = e.target.value as MatterStatus
            setSaved(false)
            setF({ ...f, status, closed_on: status === 'closed' ? f.closed_on || toIsoDate(new Date()) : '' })
          }}>
            <option value="open">Open</option>
            <option value="on_hold">On hold</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        {f.status === 'closed' && (
          <label>Closed on<input type="date" required value={f.closed_on} onChange={set('closed_on')} /></label>
        )}
        <label>
          Responsible
          <select value={f.responsible_id} onChange={set('responsible_id')}>
            <option value="">None</option>
            {(staff.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
          </select>
        </label>
        <label>
          Work type
          <select value={f.work_type} onChange={set('work_type')}>
            <option value="">Not set</option>
            {(types.data ?? []).filter((t) => t.active || t.code === f.work_type).map((t) => (
              <option key={t.code} value={t.code}>{t.name}</option>
            ))}
          </select>
        </label>
        <label>
          Billing basis
          <select value={f.billing_basis} onChange={set('billing_basis')}>
            <option value="hourly">Hourly</option>
            <option value="fixed">Fixed fee</option>
            <option value="capped">Capped</option>
          </select>
        </label>
        <label>Fee / cap<input value={f.fee} onChange={set('fee')} /></label>
        <label>Estimate<input value={f.estimate} onChange={set('estimate')} /></label>
      </div>
      {blockers.length > 0 && (
        <div className="notice">
          This matter cannot be closed yet: {blockers.join('; ')}.
        </div>
      )}
      <ErrorBox error={error ?? types.error} />
      <div className="row center" style={{ marginTop: 10 }}>
        <button className="primary btn-sm">Save details</button>
        {saved && <span className="ok">Saved</span>}
        <span className="muted">Opened {formatDate(m.opened_on)}</span>
      </div>
    </form>
  )
}
