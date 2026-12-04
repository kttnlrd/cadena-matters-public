import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  createClient, createMatter, listClients, listPracticeAreas, type PracticeArea, listMatters, listStaff,
  type BillingBasis, type Client, type Matter, type Staff,
} from '../lib/db'
import { formatDate, formatMoney, parseAmount } from '../lib/logic'
import { ErrorBox, StatusBadge, errText, useLoad, useStaff } from '../components/common'

export default function Matters() {
  const { data, error, loading, reload } = useLoad<Matter[]>(listMatters, [])
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [panel, setPanel] = useState<'' | 'client' | 'matter'>('')

  const needle = q.trim().toLowerCase()
  const rows = (data ?? []).filter(
    (m) =>
      (!status || m.status === status) &&
      (!needle ||
        m.number.toLowerCase().includes(needle) ||
        m.title.toLowerCase().includes(needle) ||
        (m.clients?.name ?? '').toLowerCase().includes(needle)),
  )

  return (
    <>
      <div className="row center" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Matters</h1>
        <span className="grow" />
        <button onClick={() => setPanel(panel === 'client' ? '' : 'client')}>New client</button>
        <button className="primary" onClick={() => setPanel(panel === 'matter' ? '' : 'matter')}>New matter</button>
      </div>

      {panel === 'client' && <ClientForm onDone={() => setPanel('matter')} />}
      {panel === 'matter' && <MatterForm onDone={() => { setPanel(''); void reload() }} />}

      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          <label className="grow">
            Search
            <input placeholder="Number, title or client" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              <option value="open">Open</option>
              <option value="on_hold">On hold</option>
              <option value="closed">Closed</option>
            </select>
          </label>
        </div>
        <ErrorBox error={error} />
        {loading ? (
          <div className="muted">Loading…</div>
        ) : (
          <table>
            <thead>
              <tr><th>Number</th><th>Client</th><th>Title</th><th>Status</th><th>Responsible</th><th>Opened</th></tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td><Link to={`/matters/${m.number}`}>{m.number}</Link></td>
                  <td>{m.clients?.name}</td>
                  <td>{m.title}</td>
                  <td><StatusBadge status={m.status} /></td>
                  <td>{m.responsible?.initials}</td>
                  <td>{formatDate(m.opened_on)}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={6} className="muted">No matters.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

function ClientForm({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: '', kind: 'company', abn: '', email: '', phone: '', address: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await createClient(f)
      onDone()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2>New client</h2>
      <div className="grid2">
        <label>Name<input required value={f.name} onChange={set('name')} /></label>
        <label>
          Type
          <select value={f.kind} onChange={set('kind')}>
            {['person', 'company', 'trust', 'partnership', 'smsf'].map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        <label>ABN<input value={f.abn} onChange={set('abn')} /></label>
        <label>Email<input type="email" value={f.email} onChange={set('email')} /></label>
        <label>Phone<input value={f.phone} onChange={set('phone')} /></label>
        <label>Address<input value={f.address} onChange={set('address')} /></label>
      </div>
      <ErrorBox error={error} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={busy}>Create client</button>
      </div>
    </form>
  )
}

function MatterForm({ onDone }: { onDone: () => void }) {
  const me = useStaff()
  const nav = useNavigate()
  const clients = useLoad<Client[]>(listClients, [])
  const staff = useLoad<Staff[]>(listStaff, [])
  const areas = useLoad<PracticeArea[]>(listPracticeAreas, [])
  const [f, setF] = useState({
    area: '', client_id: '', title: '', responsible_id: me.id,
    billing_basis: 'hourly' as BillingBasis, fee: '', estimate: '',
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const fee = f.fee ? parseAmount(f.fee) : null
    const estimate = f.estimate ? parseAmount(f.estimate) : null
    if (f.fee && fee === null) return setError('Fee is not a valid amount')
    if (f.estimate && estimate === null) return setError('Estimate is not a valid amount')
    if (f.billing_basis !== 'hourly' && fee === null) return setError('A fixed or capped matter needs a fee amount')
    setBusy(true)
    try {
      const m = await createMatter({
        area: f.area,
        client_id: f.client_id,
        title: f.title,
        responsible_id: f.responsible_id || null,
        billing_basis: f.billing_basis,
        fee_amount: fee,
        estimate_amount: estimate,
      })
      onDone()
      nav(`/matters/${m.number}`)
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2>New matter</h2>
      <div className="grid2">
        <label>
          Practice area
          <select required value={f.area} onChange={set('area')}>
            <option value="">Choose area…</option>
            {(areas.data ?? []).map((a) => <option key={a.code} value={a.code}>{a.name} ({a.code}-)</option>)}
          </select>
        </label>
        <label>
          Client
          <select required value={f.client_id} onChange={set('client_id')}>
            <option value="">Choose client…</option>
            {(clients.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.number} {c.name}</option>)}
          </select>
        </label>
        <label>Title<input required value={f.title} onChange={set('title')} /></label>
        <label>
          Responsible
          <select value={f.responsible_id} onChange={set('responsible_id')}>
            <option value="">None</option>
            {(staff.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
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
        {f.billing_basis !== 'hourly' && (
          <label>{f.billing_basis === 'fixed' ? 'Fixed fee' : 'Cap'} (ex GST)<input value={f.fee} onChange={set('fee')} /></label>
        )}
        <label>Estimate<input value={f.estimate} onChange={set('estimate')} /></label>
      </div>
      <ErrorBox error={error ?? clients.error ?? staff.error ?? areas.error} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={busy}>Create matter</button>
        <span className="muted">{f.area ? `Numbered ${f.area}-nnnn automatically; the area can't be changed later.` : 'Matter number is assigned automatically.'}</span>
        {f.estimate && <span className="muted">{formatMoney(parseAmount(f.estimate))}</span>}
      </div>
    </form>
  )
}
