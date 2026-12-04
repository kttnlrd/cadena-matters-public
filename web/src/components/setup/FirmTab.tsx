import { useEffect, useState, type FormEvent } from 'react'
import { EMPTY_FIRM, getFirmSettings, saveFirmSettings, type FirmSettings } from '../../lib/billing'
import { ErrorBox, errText, useLoad } from '../common'
import './setup.css'
import '../billing/billing.css'

type TextKey = Exclude<keyof FirmSettings, 'default_due_days'>

const FIELDS: { key: TextKey; label: string; multiline?: boolean; hint?: string }[] = [
  { key: 'legal_name', label: 'Legal name' },
  { key: 'trading_name', label: 'Trading name', hint: 'Shown as the heading on invoices; the legal name is used when blank.' },
  { key: 'abn', label: 'ABN' },
  { key: 'address', label: 'Address', multiline: true },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'website', label: 'Website' },
  { key: 'bank_account_name', label: 'Office account name', hint: 'For payments by EFT (the office account, never trust).' },
  { key: 'bank_bsb', label: 'BSB' },
  { key: 'bank_account_number', label: 'Account number' },
  { key: 'payment_terms', label: 'Payment terms', multiline: true, hint: 'Printed above the bank details on every invoice.' },
  { key: 'invoice_footer', label: 'Invoice footer', multiline: true, hint: 'Small print at the bottom of every invoice.' },
]

/** Firm details for the tax invoice (Setup > Firm). */
export default function FirmTab() {
  const firm = useLoad(getFirmSettings, [])
  const [form, setForm] = useState<FirmSettings>(EMPTY_FIRM)
  const [due, setDue] = useState('14')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (firm.data) {
      setForm(firm.data)
      setDue(String(firm.data.default_due_days))
    }
  }, [firm.data])

  const set = (k: TextKey, v: string) => {
    setSaved(false)
    setForm((f) => ({ ...f, [k]: v }))
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSaved(false)
    const d = Number(due)
    if (!Number.isInteger(d) || d < 0 || d > 365) return setError('Default due days must be a whole number from 0 to 365')
    setBusy(true)
    try {
      const patch: Partial<FirmSettings> = { default_due_days: d }
      for (const f of FIELDS) patch[f.key] = form[f.key].trim()
      await saveFirmSettings(patch)
      await firm.reload()
      setSaved(true)
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel">
      <h2>Firm details</h2>
      <p className="muted">Printed on every tax invoice. Leave a field blank to leave it off.</p>
      <ErrorBox error={error ?? firm.error} />
      <form onSubmit={(e) => void save(e)} className="firm-form">
        {FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}
            {f.multiline ? (
              <textarea rows={3} value={form[f.key]} onChange={(e) => set(f.key, e.target.value)} />
            ) : (
              <input value={form[f.key]} onChange={(e) => set(f.key, e.target.value)} />
            )}
            {f.hint && <span className="muted firm-hint">{f.hint}</span>}
          </label>
        ))}
        <label>
          Default due days
          <input className="setup-narrow" value={due} onChange={(e) => { setDue(e.target.value); setSaved(false) }} />
          <span className="muted firm-hint">Days from the invoice date to the due date; can be changed when posting.</span>
        </label>
        <div className="row center">
          <button className="primary" type="submit" disabled={busy || firm.loading}>Save</button>
          {saved && <span className="muted">Saved.</span>}
        </div>
      </form>
    </div>
  )
}
