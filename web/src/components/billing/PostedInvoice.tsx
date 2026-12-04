import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  accountTrustBalance, payFromTrust, recordPayment, voidInvoice,
  type FirmSettings, type InvoiceBalance, type InvoiceLine, type InvoiceRow, type PayMethod, type PaymentRow,
} from '../../lib/billing'
import { listTrustAccounts, type TrustAccount } from '../../lib/db'
import { formatDate, formatMoney, parseAmount, toIsoDate } from '../../lib/logic'
import { canBill, usePerms } from '../../lib/perms'
import { ErrorBox, errText, useLoad } from '../common'
import InvoiceDocument from './InvoiceDocument'
import './billing.css'

const METHODS: PayMethod[] = ['eft', 'card', 'bpay', 'cheque', 'other']

export default function PostedInvoice({
  invoice, lines, payments, balance, firm, onChanged,
}: {
  invoice: InvoiceRow
  firm: FirmSettings
  lines: InvoiceLine[]
  payments: PaymentRow[]
  balance: InvoiceBalance
  onChanged: () => Promise<void>
}) {
  const perms = usePerms()
  const isVoid = invoice.status === 'void'
  const canPost = canBill(perms, 'post')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await fn()
      await onChanged()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="row no-print" style={{ marginBottom: 10 }}>
        <button onClick={() => window.print()}>Print / Save as PDF</button>
      </div>
      <ErrorBox error={error} />

      <InvoiceDocument invoice={invoice} lines={lines} firm={firm} watermark={isVoid ? 'VOID' : undefined}>
        {!isVoid && (
          <>
            <div><span>Paid</span><span>{formatMoney(balance.paid)}</span></div>
            <div className="grand"><span>Amount owing</span><span>{formatMoney(balance.owing)}</span></div>
          </>
        )}
      </InvoiceDocument>

      {payments.length > 0 && (
        <div className="tax-invoice print-panel ti-payments">
          <h3>Payments received</h3>
          <table>
            <thead><tr><th>Date</th><th>Method</th><th>Reference</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.paid_on)}</td><td>{p.method}</td><td>{p.reference}</td>
                  <td className="num">{formatMoney(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="no-print muted">
        <Link to={`/matters/${invoice.matters?.number}`}>Back to matter</Link> · <Link to="/billing">Billing</Link>
      </p>

      {!isVoid && canPost && balance.owing > 0 && (
        <PaymentForm invoice={invoice} balance={balance} busy={busy} run={run} />
      )}
      {!isVoid && perms.trust === 'post' && balance.owing > 0 && (
        <TrustPayForm invoice={invoice} balance={balance} busy={busy} run={run} />
      )}
      {!isVoid && canPost && <VoidForm hasPayments={payments.length > 0} busy={busy} onVoid={(r) => run(() => voidInvoice(invoice.id, r))} />}
    </>
  )
}

type Run = (fn: () => Promise<void>) => Promise<void>

function PaymentForm({ invoice, balance, busy, run }: { invoice: InvoiceRow; balance: InvoiceBalance; busy: boolean; run: Run }) {
  const [paidOn, setPaidOn] = useState(toIsoDate(new Date()))
  const [amount, setAmount] = useState(balance.owing.toFixed(2))
  const [method, setMethod] = useState<PayMethod>('eft')
  const [reference, setReference] = useState('')
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => setAmount(balance.owing.toFixed(2)), [balance.owing])

  return (
    <div className="panel no-print">
      <h2>Record payment</h2>
      <ErrorBox error={err} />
      <div className="row">
        <label>Date<input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
        <label>Amount<input className="amt-input" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label>
          Method
          <select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            {METHODS.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
          </select>
        </label>
        <label className="grow">Reference<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>
        <button
          className="primary" disabled={busy}
          onClick={() => {
            const a = parseAmount(amount)
            if (a === null) return setErr('Enter a valid amount')
            setErr(null)
            void run(() => recordPayment(invoice.id, paidOn, a, method, reference)).then(() => setReference(''))
          }}
        >
          Record
        </button>
      </div>
    </div>
  )
}

function TrustPayForm({ invoice, balance, busy, run }: { invoice: InvoiceRow; balance: InvoiceBalance; busy: boolean; run: Run }) {
  const accounts = useLoad<TrustAccount[]>(listTrustAccounts, [])
  const [accountId, setAccountId] = useState('')
  const [trustBal, setTrustBal] = useState<number | null>(null)
  const [paidOn, setPaidOn] = useState(toIsoDate(new Date()))
  const [amount, setAmount] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!accountId && accounts.data?.length) setAccountId(accounts.data[0].id)
  }, [accounts.data, accountId])

  useEffect(() => {
    if (!accountId) return
    let live = true
    accountTrustBalance(invoice.matter_id, accountId)
      .then((b) => {
        if (!live) return
        setTrustBal(b)
        setAmount(Math.max(0, Math.min(balance.owing, b)).toFixed(2))
      })
      .catch((e) => live && setErr(errText(e)))
    return () => { live = false }
  }, [accountId, invoice.matter_id, balance.owing])

  return (
    <div className="panel no-print">
      <h2>Pay from trust</h2>
      <ErrorBox error={err ?? accounts.error} />
      <div className="row">
        <label>
          Trust account
          <select value={accountId} onChange={(e) => { setAccountId(e.target.value); setConfirm(false) }}>
            {(accounts.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <div>
          <div className="muted" style={{ fontSize: 12 }}>Matter trust balance</div>
          <b>{trustBal === null ? '…' : formatMoney(trustBal)}</b>
        </div>
        <label>Date<input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
        <label>Amount<input className="amt-input" value={amount} onChange={(e) => { setAmount(e.target.value); setConfirm(false) }} /></label>
        {confirm ? (
          <>
            <button
              className="primary" disabled={busy}
              onClick={() => {
                const a = parseAmount(amount)
                if (a === null) return setErr('Enter a valid amount')
                setErr(null)
                void run(() => payFromTrust(invoice.id, accountId, paidOn, a)).then(() => setConfirm(false))
              }}
            >
              Confirm transfer
            </button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
          </>
        ) : (
          <button disabled={busy || !accountId || !(trustBal && trustBal > 0)} onClick={() => setConfirm(true)}>
            Pay from trust
          </button>
        )}
      </div>
    </div>
  )
}

function VoidForm({ hasPayments, busy, onVoid }: { hasPayments: boolean; busy: boolean; onVoid: (reason: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState(false)
  if (hasPayments) {
    return <div className="panel no-print muted">This invoice has payments, so it cannot be voided.</div>
  }
  return (
    <div className="panel no-print">
      {!open ? (
        <button className="danger" onClick={() => setOpen(true)}>Void invoice</button>
      ) : (
        <div className="row">
          <label className="grow">Reason for voiding<input value={reason} onChange={(e) => { setReason(e.target.value); setConfirm(false) }} /></label>
          {confirm ? (
            <button className="danger" disabled={busy || !reason.trim()} onClick={() => void onVoid(reason.trim())}>Confirm void</button>
          ) : (
            <button className="danger" disabled={!reason.trim()} onClick={() => setConfirm(true)}>Void</button>
          )}
          <button onClick={() => { setOpen(false); setConfirm(false) }}>Cancel</button>
        </div>
      )}
      <p className="muted" style={{ margin: '6px 0 0' }}>Voiding returns the invoice's time and disbursements to unbilled WIP.</p>
    </div>
  )
}
