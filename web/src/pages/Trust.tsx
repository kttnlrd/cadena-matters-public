import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  listMatters, listReconciliations, listTrustAccounts, listTrustBalances, listTrustTransactions,
  postTrustTransaction, recordTrustReconciliation, reverseTrustTransaction, type Matter,
} from '../lib/db'
import {
  buildTrustLines, formatDate, formatMoney, parseAmount, toIsoDate, type TrustFormKind,
} from '../lib/logic'
import { ErrorBox, MatterSelect, errText, useLoad } from '../components/common'

const KINDS: { kind: TrustFormKind; label: string }[] = [
  { kind: 'receipt', label: 'Receipt' },
  { kind: 'withdrawal', label: 'Withdrawal' },
  { kind: 'transfer_to_office', label: 'Transfer to office' },
  { kind: 'inter_matter_transfer', label: 'Inter-matter transfer' },
]

export default function Trust() {
  const accounts = useLoad(listTrustAccounts, [])
  const matters = useLoad<Matter[]>(listMatters, [])
  const [accountId, setAccountId] = useState('')

  useEffect(() => {
    if (!accountId && accounts.data?.length) setAccountId(accounts.data[0].id)
  }, [accounts.data, accountId])

  const byId = new Map((matters.data ?? []).map((m) => [m.id, m]))

  return (
    <>
      <div className="row center" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Trust</h1>
        <label className="inline">
          Account
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {(accounts.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>{a.name} (BSB {a.bsb} / {a.account_number})</option>
            ))}
          </select>
        </label>
      </div>
      <ErrorBox error={accounts.error ?? matters.error} />
      {accounts.data && !accounts.data.length && <div className="notice">No trust accounts have been set up.</div>}
      {accountId && <AccountView key={accountId} accountId={accountId} byId={byId} />}
    </>
  )
}

function AccountView({ accountId, byId }: { accountId: string; byId: Map<string, Matter> }) {
  const balances = useLoad(() => listTrustBalances(accountId), [accountId])
  const txns = useLoad(() => listTrustTransactions(accountId), [accountId])
  const recs = useLoad(() => listReconciliations(accountId), [accountId])
  const refresh = () => {
    void balances.reload()
    void txns.reload()
    void recs.reload()
  }

  const rows = [...(balances.data ?? [])].sort((a, b) =>
    (byId.get(a.matter_id)?.number ?? '').localeCompare(byId.get(b.matter_id)?.number ?? ''),
  )
  const total = rows.reduce((s, r) => s + r.balance, 0)
  const reversed = new Set((txns.data ?? []).map((t) => t.reverses_id).filter(Boolean))

  return (
    <>
      <div className="panel">
        <h2>Balances by matter</h2>
        <ErrorBox error={balances.error} />
        <table>
          <thead><tr><th>Matter</th><th>Client</th><th>Title</th><th className="num">Balance</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const m = byId.get(r.matter_id)
              return (
                <tr key={r.matter_id}>
                  <td>{m ? <Link to={`/matters/${m.number}`}>{m.number}</Link> : r.matter_id}</td>
                  <td>{m?.clients?.name}</td>
                  <td>{m?.title}</td>
                  <td className={`num ${r.balance < 0 ? 'bad' : ''}`}>{formatMoney(r.balance)}</td>
                </tr>
              )
            })}
            {!rows.length && <tr><td colSpan={4} className="muted">No balances.</td></tr>}
            {rows.length > 0 && (
              <tr className="total"><td colSpan={3}>Total ledger balance</td><td className="num">{formatMoney(total)}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <PostForm accountId={accountId} onPosted={refresh} />

      <div className="panel">
        <h2>Transactions</h2>
        <ErrorBox error={txns.error} />
        <table>
          <thead>
            <tr>
              <th>No.</th><th>Date</th><th>Type</th><th>Receipt</th><th>Details</th><th>Matters</th>
              <th className="num">Amount</th><th />
            </tr>
          </thead>
          <tbody>
            {(txns.data ?? []).map((t) => {
              const isReversed = reversed.has(t.id)
              const amount = t.trust_entries.reduce((s, e) => s + Math.abs(e.amount), 0) / (t.kind === 'inter_matter_transfer' ? 2 : 1)
              return (
                <tr key={t.id} className={isReversed ? 'reversed' : ''}>
                  <td>{t.txn_no}</td>
                  <td>{formatDate(t.txn_date)}</td>
                  <td>{t.kind.replace(/_/g, ' ')}</td>
                  <td>{t.receipt_no}</td>
                  <td>
                    {t.counterparty}: {t.description}
                    {t.authority_ref ? ` (authority ${t.authority_ref})` : ''}
                  </td>
                  <td>
                    {t.trust_entries.map((e) => (
                      <div key={e.matter_id}>
                        {byId.get(e.matter_id)?.number ?? '?'} {formatMoney(e.amount)}
                      </div>
                    ))}
                  </td>
                  <td className="num">{formatMoney(amount)}</td>
                  <td>
                    {t.kind !== 'reversal' && !isReversed && (
                      <ReverseButton id={t.id} txnNo={t.txn_no} onDone={refresh} />
                    )}
                    {isReversed && <span className="muted">reversed</span>}
                  </td>
                </tr>
              )
            })}
            {!(txns.data ?? []).length && <tr><td colSpan={8} className="muted">No transactions.</td></tr>}
          </tbody>
        </table>
      </div>

      <div id="reconciliation" />
      <ReconForm accountId={accountId} onDone={refresh} />

      <div className="panel">
        <h2>Reconciliation history</h2>
        <ErrorBox error={recs.error} />
        <table>
          <thead>
            <tr>
              <th>As at</th><th>Reconciled</th><th className="num">Bank</th><th className="num">Unpresented</th>
              <th className="num">Uncleared</th><th className="num">Cashbook</th><th className="num">Ledgers</th>
              <th className="num">Negative ledgers</th><th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {(recs.data ?? []).map((r) => (
              <tr key={r.id}>
                <td>{formatDate(r.as_at)}</td>
                <td className={r.reconciled ? 'ok' : 'bad'}>{r.reconciled ? 'Yes' : 'No'}</td>
                <td className="num">{formatMoney(r.bank_statement_balance)}</td>
                <td className="num">{formatMoney(r.unpresented_total)}</td>
                <td className="num">{formatMoney(r.uncleared_total)}</td>
                <td className="num">{formatMoney(r.cashbook_balance)}</td>
                <td className="num">{formatMoney(r.ledger_total)}</td>
                <td className="num">{r.negative_ledgers}</td>
                <td>{r.notes}</td>
              </tr>
            ))}
            {!(recs.data ?? []).length && <tr><td colSpan={9} className="muted">No reconciliations recorded.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}

function ReverseButton({ id, txnNo, onDone }: { id: string; txnNo: number; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  async function go(e: FormEvent) {
    e.preventDefault()
    if (!reason.trim()) return setError('Give a reason for the reversal')
    setError(null)
    setBusy(true)
    try {
      await reverseTrustTransaction(id, toIsoDate(new Date()), reason.trim())
      setOpen(false)
      onDone()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }
  if (!open) return <button className="link bad" onClick={() => setOpen(true)}>Reverse</button>
  return (
    <form className="row center" onSubmit={go}>
      <input
        autoFocus aria-label={`Reason for reversing transaction ${txnNo}`} placeholder="Reason for reversal"
        value={reason} onChange={(e) => setReason(e.target.value)}
      />
      <button className="bad" disabled={busy}>Reverse</button>
      <button type="button" className="link" onClick={() => { setOpen(false); setError(null) }}>Cancel</button>
      {error && <div className="bad">{error}</div>}
    </form>
  )
}

function PostForm({ accountId, onPosted }: { accountId: string; onPosted: () => void }) {
  const [kind, setKind] = useState<TrustFormKind>('receipt')
  const [f, setF] = useState({
    date: toIsoDate(new Date()), method: 'eft', counterparty: '', description: '',
    reference: '', authority: '', matter: '', toMatter: '', amount: '',
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const needsAuthority = kind === 'withdrawal' || kind === 'transfer_to_office'

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const amount = parseAmount(f.amount)
    if (!amount) return setError('Enter the amount as a positive number')
    if (needsAuthority && !f.authority.trim()) return setError('An authority reference is required')
    setBusy(true)
    try {
      await postTrustTransaction({
        account_id: accountId,
        kind,
        txn_date: f.date,
        method: kind === 'inter_matter_transfer' ? 'internal' : f.method,
        counterparty: f.counterparty,
        description: f.description,
        lines: buildTrustLines(kind, amount, f.matter, f.toMatter),
        reference: f.reference,
        authority_ref: needsAuthority ? f.authority.trim() : null,
      })
      setF({ ...f, counterparty: '', description: '', reference: '', authority: '', amount: '' })
      onPosted()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  const party = kind === 'receipt' ? 'Received from' : kind === 'inter_matter_transfer' ? 'Client' : 'Paid to'

  return (
    <form className="panel" onSubmit={submit}>
      <h2>Post a transaction</h2>
      <div className="tabs">
        {KINDS.map((k) => (
          <button type="button" key={k.kind} className={kind === k.kind ? 'active' : ''} onClick={() => setKind(k.kind)}>
            {k.label}
          </button>
        ))}
      </div>
      <div className="grid2">
        <label>Date<input type="date" required value={f.date} onChange={set('date')} /></label>
        <label>
          {kind === 'inter_matter_transfer' ? 'From matter' : 'Matter'}
          <MatterSelect value={f.matter} onChange={(id) => setF({ ...f, matter: id })} openOnly={false} />
        </label>
        {kind === 'inter_matter_transfer' && (
          <label>
            To matter
            <MatterSelect value={f.toMatter} onChange={(id) => setF({ ...f, toMatter: id })} exclude={f.matter} openOnly={false} />
          </label>
        )}
        <label>Amount<input required inputMode="decimal" placeholder="0.00" value={f.amount} onChange={set('amount')} /></label>
        {kind !== 'inter_matter_transfer' && (
          <label>
            Method
            <select value={f.method} onChange={set('method')}>
              {['eft', 'bpay', 'cheque', 'cash'].map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
        )}
        <label>{party}<input required value={f.counterparty} onChange={set('counterparty')} /></label>
        <label>Description<input required value={f.description} onChange={set('description')} /></label>
        <label>Bank / cheque reference<input value={f.reference} onChange={set('reference')} /></label>
        {needsAuthority && (
          <label>Authority reference<input required value={f.authority} onChange={set('authority')} /></label>
        )}
      </div>
      <ErrorBox error={error} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={busy}>Post</button>
      </div>
    </form>
  )
}

function ReconForm({ accountId, onDone }: { accountId: string; onDone: () => void }) {
  const [f, setF] = useState({ asAt: toIsoDate(new Date()), bank: '', unpresented: '0', uncleared: '0', notes: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  const money = (s: string): number | null => {
    const t = s.replace(/[$,\s]/g, '')
    return /^-?\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const bank = money(f.bank)
    const unpresented = money(f.unpresented)
    const uncleared = money(f.uncleared)
    if (bank === null || unpresented === null || uncleared === null) return setError('Enter valid dollar amounts')
    setBusy(true)
    try {
      await recordTrustReconciliation({
        account_id: accountId, as_at: f.asAt, bank_balance: bank, unpresented, uncleared, notes: f.notes,
      })
      setF({ ...f, bank: '', unpresented: '0', uncleared: '0', notes: '' })
      onDone()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2>Record reconciliation</h2>
      <div className="grid2">
        <label>As at<input type="date" required value={f.asAt} onChange={set('asAt')} /></label>
        <label>Bank statement balance<input required value={f.bank} onChange={set('bank')} /></label>
        <label>Unpresented withdrawals<input value={f.unpresented} onChange={set('unpresented')} /></label>
        <label>Uncleared deposits<input value={f.uncleared} onChange={set('uncleared')} /></label>
      </div>
      <label style={{ marginTop: 10 }}>Notes<textarea value={f.notes} onChange={set('notes')} /></label>
      <ErrorBox error={error} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={busy}>Record reconciliation</button>
      </div>
    </form>
  )
}
