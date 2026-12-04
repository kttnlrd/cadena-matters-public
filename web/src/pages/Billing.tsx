import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { listMatters, type Matter } from '../lib/db'
import {
  daysOverdue, estimateAlert, filterWorklist, hoursText, listBalances, listBillingWorklist, listInvoices, worklistTotal,
  type BillingWorklistRow, type WorklistFilter,
} from '../lib/billing'
import { formatDate, formatMoney, toIsoDate } from '../lib/logic'
import { ErrorBox, StatusBadge, useLoad, useStaff, useTabParam } from '../components/common'
import '../components/billing/billing.css'

type Tab = 'worklist' | 'drafts' | 'invoices'

export default function Billing() {
  const [tab, setTab] = useTabParam<Tab>(['worklist', 'drafts', 'invoices'], 'worklist')
  return (
    <>
      <h1>Billing</h1>
      <div className="tabs">
        {(['worklist', 'drafts', 'invoices'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === 'worklist' && <Worklist />}
      {tab === 'drafts' && <Drafts />}
      {tab === 'invoices' && <Invoices />}
    </>
  )
}

const FILTERS: { id: WorklistFilter; label: string }[] = [
  { id: 'all', label: 'All matters' },
  { id: 'mine', label: 'My matters' },
  { id: 'drafts', label: 'Has draft' },
]
const FILTER_KEY = 'billing.worklistFilter'
const DRAFT_TIP = 'Draft time, not yet posted'
const POSTED_TIP = 'Posted to WIP, not yet billed (time and disbursements, net of write-downs and write-ups)'

function EstimateCell({ r }: { r: BillingWorklistRow }) {
  if (!r.estimate_amount) return null
  const a = estimateAlert(r.estimate_used_pct)
  return (
    <>
      {formatMoney(r.estimate_amount)}
      {r.estimate_used_pct !== null && (
        <div className="wl-sub">
          <span className={a ? `est-${a}` : ''}>
            {r.estimate_used_pct.toLocaleString('en-AU', { maximumFractionDigits: 1 })}% used
          </span>
          {a && <span className={`est-badge est-${a}`}>{a >= 100 ? 'Over' : `${a}%`}</span>}
        </div>
      )}
    </>
  )
}

function Worklist() {
  const navigate = useNavigate()
  const me = useStaff()
  const matters = useLoad<Matter[]>(listMatters, [])
  const wl = useLoad(listBillingWorklist, [])
  const [filter, setFilterState] = useState<WorklistFilter>(() => {
    const v = localStorage.getItem(FILTER_KEY)
    return v === 'mine' || v === 'drafts' ? v : 'all'
  })
  const setFilter = (f: WorklistFilter) => {
    setFilterState(f)
    localStorage.setItem(FILTER_KEY, f)
  }
  const [text, setText] = useState('')

  const rows = useMemo(() => {
    const byId = new Map((matters.data ?? []).map((m) => [m.id, m]))
    const q = text.trim().toLowerCase()
    return filterWorklist(wl.data ?? [], filter, me.id)
      .map((r) => ({ r, m: byId.get(r.matter_id) }))
      .filter(({ r, m }) => {
        if (!q) return true
        return [r.number, r.title, m?.clients?.name, m?.responsible?.display_name, m?.responsible?.initials]
          .some((s) => (s ?? '').toLowerCase().includes(q))
      })
      .sort((a, b) => worklistTotal(b.r) - worklistTotal(a.r))
  }, [matters.data, wl.data, filter, text, me.id])

  const sum = (f: (r: BillingWorklistRow) => number) => rows.reduce((s, x) => s + f(x.r), 0)
  const empty = filter === 'mine' ? 'No matters of yours have time to bill.'
    : filter === 'drafts' ? 'No matter has a draft invoice.' : 'No unbilled time or draft invoices.'

  return (
    <div className="panel">
      <div className="row center" style={{ marginBottom: 8 }}>
        <div className="wl-filters" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        <label className="grow">
          Search
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Matter, client or responsible" />
        </label>
        <button onClick={() => void wl.reload()}>Refresh</button>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Every matter with time not yet billed, or a draft invoice, biggest first. Click a row for the matter, Bill for its billing.
      </p>
      <ErrorBox error={matters.error ?? wl.error} />
      <table className="wl-table">
        <thead>
          <tr>
            <th>Matter</th>
            <th>Responsible</th>
            <th className="num" title={DRAFT_TIP}>Draft hrs</th>
            <th className="num" title={DRAFT_TIP + ' (billable value)'}>Draft $</th>
            <th className="num" title={POSTED_TIP}>Posted hrs</th>
            <th className="num" title={POSTED_TIP}>Posted $</th>
            <th className="num">Total hrs</th>
            <th className="num">Total $</th>
            <th className="num" title="Open draft invoices, excluding GST">Draft invoice $</th>
            <th className="num">Trust held</th>
            <th className="num" title="Used = unbilled WIP + draft invoices + invoiced, ex GST. Coloured at 75, 90 and 100%">Estimate</th>
            <th title="Open billing notes">Notes</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ r, m }) => (
            <tr key={r.matter_id} className="clickable" onClick={() => navigate(`/matters/${r.number}`)}>
              <td>
                {r.number} {r.title}
                {m?.clients?.name && <div className="wl-sub">{m.clients.name}</div>}
              </td>
              <td>{m?.responsible?.display_name ?? ''}</td>
              <td className="num">{hoursText(r.draft_minutes)}</td>
              <td className="num">{r.draft_value ? formatMoney(r.draft_value) : ''}</td>
              <td className="num">{hoursText(r.posted_minutes)}</td>
              <td className="num">
                {formatMoney(r.posted_time + r.posted_disb)}
                {r.posted_disb !== 0 && <div className="wl-sub">incl. disb. {formatMoney(r.posted_disb)}</div>}
              </td>
              <td className="num">{hoursText(r.draft_minutes + r.posted_minutes)}</td>
              <td className="num"><b>{formatMoney(worklistTotal(r))}</b></td>
              <td className="num">
                {r.draft_invoices > 0 && (
                  <>
                    {formatMoney(r.draft_invoice_ex_gst)}
                    {r.draft_invoices > 1 && <div className="wl-sub">{r.draft_invoices} drafts</div>}
                  </>
                )}
              </td>
              <td className="num">{r.trust_held ? formatMoney(r.trust_held) : ''}</td>
              <td className="num"><EstimateCell r={r} /></td>
              <td>
                {r.open_notes > 0 && (
                  <span className="note-count" title={r.notes ?? ''} aria-label={`${r.open_notes} open billing notes`}>
                    {r.open_notes}
                  </span>
                )}
              </td>
              <td onClick={(e) => e.stopPropagation()}>
                <Link to={`/matters/${r.number}?tab=billing`} title="Open this matter's billing">Bill</Link>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={13} className="muted">{wl.loading ? 'Loading…' : empty}</td></tr>}
          {rows.length > 1 && (
            <tr className="wl-total">
              <td colSpan={2}>{rows.length} matters</td>
              <td className="num">{hoursText(sum((r) => r.draft_minutes))}</td>
              <td className="num">{formatMoney(sum((r) => r.draft_value))}</td>
              <td className="num">{hoursText(sum((r) => r.posted_minutes))}</td>
              <td className="num">{formatMoney(sum((r) => r.posted_time + r.posted_disb))}</td>
              <td className="num">{hoursText(sum((r) => r.draft_minutes + r.posted_minutes))}</td>
              <td className="num">{formatMoney(sum(worklistTotal))}</td>
              <td className="num">{formatMoney(sum((r) => r.draft_invoice_ex_gst))}</td>
              <td className="num">{formatMoney(sum((r) => r.trust_held))}</td>
              <td colSpan={3} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

function Drafts() {
  const navigate = useNavigate()
  const drafts = useLoad(() => listInvoices('draft'), [])
  return (
    <div className="panel">
      <ErrorBox error={drafts.error} />
      <table>
        <thead>
          <tr><th>Matter</th><th>Client</th><th>Created</th><th className="num">Total</th><th /></tr>
        </thead>
        <tbody>
          {(drafts.data ?? []).map((d) => (
            <tr key={d.id} className="clickable" onClick={() => navigate(`/billing/invoices/${d.id}`)}>
              <td>{d.matters?.number} {d.matters?.title}</td>
              <td>{d.clients?.name}</td>
              <td>{formatDate(d.created_at)}</td>
              <td className="num">{formatMoney(d.total)}</td>
              <td><Link to={`/billing/invoices/${d.id}`}>Open</Link></td>
            </tr>
          ))}
          {!drafts.data?.length && <tr><td colSpan={5} className="muted">{drafts.loading ? 'Loading…' : 'No draft invoices.'}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function Invoices() {
  const navigate = useNavigate()
  const invoices = useLoad(() => listInvoices('posted_void'), [])
  const balances = useLoad(listBalances, [])
  const [status, setStatus] = useState('')
  const [owingOnly, setOwingOnly] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const today = toIsoDate(new Date())

  const rows = (invoices.data ?? [])
    .map((i) => ({ i, b: balances.data?.get(i.id) }))
    .filter(({ i, b }) => {
      if (status && i.status !== status) return false
      if (owingOnly && !((b?.owing ?? 0) > 0 && i.status === 'posted')) return false
      if (from && (i.invoice_date ?? '') < from) return false
      if (to && (i.invoice_date ?? '') > to) return false
      return true
    })
    .sort((a, b) => (b.i.number ?? '').localeCompare(a.i.number ?? ''))

  return (
    <div className="panel">
      <div className="row" style={{ marginBottom: 8 }}>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="posted">Posted</option>
            <option value="void">Void</option>
          </select>
        </label>
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="inline">
          <input type="checkbox" checked={owingOnly} onChange={(e) => setOwingOnly(e.target.checked)} /> Owing only
        </label>
      </div>
      <ErrorBox error={invoices.error ?? balances.error} />
      <table>
        <thead>
          <tr>
            <th>Number</th><th>Matter</th><th>Client</th><th>Date</th><th>Due</th><th className="num">Total</th>
            <th className="num">Paid</th><th className="num">Owing</th><th>Status</th><th className="num">Days overdue</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ i, b }) => {
            const over = daysOverdue(i.due_date, b?.owing ?? 0, i.status, today)
            return (
              <tr key={i.id} className="clickable" onClick={() => navigate(`/billing/invoices/${i.id}`)}>
                <td><Link to={`/billing/invoices/${i.id}`} onClick={(e) => e.stopPropagation()}>{i.number}</Link></td>
                <td>{i.matters?.number}</td>
                <td>{i.clients?.name}</td>
                <td>{formatDate(i.invoice_date)}</td>
                <td>{formatDate(i.due_date)}</td>
                <td className="num">{formatMoney(i.total)}</td>
                <td className="num">{formatMoney(b?.paid ?? 0)}</td>
                <td className="num">{i.status === 'void' ? '' : formatMoney(b?.owing ?? 0)}</td>
                <td><StatusBadge status={i.status} /></td>
                <td className={`num ${over > 0 ? 'bad' : ''}`}>{over > 0 ? over : ''}</td>
              </tr>
            )
          })}
          {!rows.length && <tr><td colSpan={10} className="muted">{invoices.loading ? 'Loading…' : 'No invoices.'}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
