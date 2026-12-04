import { useState } from 'react'
import { formatMoney, parseAmount } from '../../lib/logic'
import { deleteMatterRate, listAllStaff, listMatterRates, setMatterRate } from '../../lib/setup'
import { ErrorBox, MatterSelect, errText, useLoad } from '../common'
import './setup.css'

export default function RatesTab() {
  const [matterId, setMatterId] = useState('')
  const staff = useLoad(listAllStaff, [])
  const rates = useLoad(() => (matterId ? listMatterRates(matterId) : Promise.resolve([])), [matterId])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  const rateOf = (id: string) => rates.data?.find((r) => r.staff_id === id)?.rate

  async function save(staffId: string) {
    setError(null)
    const rate = parseAmount(drafts[staffId] ?? '')
    if (rate === null || rate < 0) return setError('Rate is not a valid amount')
    try {
      await setMatterRate(matterId, staffId, rate)
      setDrafts({ ...drafts, [staffId]: undefined as unknown as string })
      await rates.reload()
    } catch (e) {
      setError(errText(e))
    }
  }
  async function clear(staffId: string) {
    setError(null)
    try {
      await deleteMatterRate(matterId, staffId)
      await rates.reload()
    } catch (e) {
      setError(errText(e))
    }
  }

  return (
    <div className="panel">
      <h2>Matter rate overrides</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        A matter rate replaces the person's default rate for new time on that matter. Existing entries keep their rate.
      </p>
      <label style={{ maxWidth: 480 }}>
        Matter
        <MatterSelect value={matterId} onChange={(id) => { setMatterId(id); setDrafts({}) }} openOnly={false} />
      </label>
      <ErrorBox error={error ?? rates.error ?? staff.error} />
      {matterId && (
        <table style={{ marginTop: 10 }}>
          <thead>
            <tr><th>Person</th><th className="num">Default rate</th><th className="num">Matter rate</th><th>Set rate</th><th /></tr>
          </thead>
          <tbody>
            {(staff.data ?? []).filter((s) => s.active).map((s) => {
              const cur = rateOf(s.id)
              const draft = drafts[s.id]
              return (
                <tr key={s.id}>
                  <td>{s.display_name}</td>
                  <td className="num">{formatMoney(s.default_rate)}</td>
                  <td className="num">{cur === undefined ? <span className="muted">default</span> : formatMoney(cur)}</td>
                  <td>
                    <input
                      aria-label={`Matter rate for ${s.display_name}`}
                      className="setup-narrow"
                      value={draft ?? ''}
                      placeholder={cur === undefined ? '' : String(cur)}
                      onChange={(e) => setDrafts({ ...drafts, [s.id]: e.target.value })}
                    />
                  </td>
                  <td>
                    <div className="row center">
                      <button className="btn-sm primary" disabled={!draft?.trim()} onClick={() => void save(s.id)}>Save</button>
                      {cur !== undefined && <button className="btn-sm" onClick={() => void clear(s.id)}>Use default</button>}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
