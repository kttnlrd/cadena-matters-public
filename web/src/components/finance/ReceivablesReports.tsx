import { useState } from 'react'
import {
  downloadCsv, getDebtors, getDebtorsByClient, getInvoices, getReceipts, getWipTrust, sum,
} from '../../lib/finance'
import { formatDate } from '../../lib/logic'
import { ErrorBox, useLoad } from '../common'
import { Empty, MatterLink, Money, Num, type Range } from './shared'

const AGES: [string, 'current_amt' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus'][] = [
  ['Current', 'current_amt'], ['1-30', 'd1_30'], ['31-60', 'd31_60'], ['61-90', 'd61_90'], ['90+', 'd90_plus'],
]

export function DebtorsReport({ range }: { range: Range }) {
  const inv = useLoad(() => getDebtors(range.asAt), [range.asAt])
  const cli = useLoad(() => getDebtorsByClient(range.asAt), [range.asAt])
  const [view, setView] = useState<'client' | 'invoice'>('client')
  const ci = cli.data ?? []
  const iv = inv.data ?? []
  return (
    <div className="panel">
      <div className="fin-actions">
        <h2>Debtors as at {formatDate(range.asAt)}</h2>
        <label className="inline">
          View
          <select value={view} onChange={(e) => setView(e.target.value as 'client' | 'invoice')}>
            <option value="client">By client</option>
            <option value="invoice">By invoice</option>
          </select>
        </label>
      </div>
      <ErrorBox error={inv.error ?? cli.error} />
      {view === 'client' ? (
        <table className="fin-table">
          <thead>
            <tr>
              <th>Client</th><th className="num">Invoices</th><th className="num">Owing</th>
              {AGES.map(([l]) => <th key={l} className="num">{l}</th>)}
            </tr>
          </thead>
          <tbody>
            {ci.map((r) => (
              <tr key={r.client_id}>
                <td>{r.client_name}</td><Num v={r.invoices} /><Money v={r.owing} />
                {AGES.map(([l, k]) => <Money key={l} v={r[k]} />)}
              </tr>
            ))}
            {!ci.length && <Empty cols={8} loading={cli.loading} />}
            {ci.length > 0 && (
              <tr className="total">
                <td>Total</td><Num v={sum(ci, (r) => r.invoices)} /><Money v={sum(ci, (r) => r.owing)} />
                {AGES.map(([l, k]) => <Money key={l} v={sum(ci, (r) => r[k])} />)}
              </tr>
            )}
          </tbody>
        </table>
      ) : (
        <table className="fin-table">
          <thead>
            <tr>
              <th>Invoice</th><th>Client</th><th>Matter</th><th>Date</th><th>Due</th>
              <th className="num">Total</th><th className="num">Paid</th><th className="num">Owing</th>
              {AGES.map(([l]) => <th key={l} className="num">{l}</th>)}
            </tr>
          </thead>
          <tbody>
            {iv.map((r) => (
              <tr key={r.invoice_id}>
                <td>{r.number}</td><td>{r.client_name}</td><td><MatterLink number={r.matter_number} /></td>
                <td>{formatDate(r.invoice_date)}</td><td>{formatDate(r.due_date)}</td>
                <Money v={r.total} /><Money v={r.paid} /><Money v={r.owing} />
                {AGES.map(([l, k]) => <Money key={l} v={r[k]} />)}
              </tr>
            ))}
            {!iv.length && <Empty cols={13} loading={inv.loading} />}
            {iv.length > 0 && (
              <tr className="total">
                <td colSpan={5}>Total</td><Money v={sum(iv, (r) => r.total)} /><Money v={sum(iv, (r) => r.paid)} />
                <Money v={sum(iv, (r) => r.owing)} />
                {AGES.map(([l, k]) => <Money key={l} v={sum(iv, (r) => r[k])} />)}
              </tr>
            )}
          </tbody>
        </table>
      )}
      <p className="fin-note">
        Days are counted past the due date; payments after the as-at date are ignored. Void and draft invoices are excluded.
      </p>
    </div>
  )
}

export function WipTrustReport() {
  const rows = useLoad(getWipTrust, [])
  const d = rows.data ?? []
  return (
    <div className="panel">
      <div className="fin-actions"><h2>WIP and trust, open matters</h2></div>
      <ErrorBox error={rows.error} />
      <table className="fin-table">
        <thead>
          <tr>
            <th>Matter</th><th>Client</th><th>Title</th><th className="num">Unbilled WIP</th><th className="num">Draft invoices</th>
            <th className="num">Owing</th><th className="num">Trust balance</th><th>Trust covers</th>
          </tr>
        </thead>
        <tbody>
          {d.map((r) => (
            <tr key={r.matter_id}>
              <td><MatterLink number={r.matter_number} /></td><td>{r.client_name}</td><td>{r.title}</td>
              <Money v={r.wip} /><Money v={r.draft_amount} /><Money v={r.owing} /><Money v={r.trust_balance} />
              <td>{r.wip + r.owing > 0 ? (r.trust_covers ? <span className="ok">Yes</span> : <span className="bad">No</span>) : ''}</td>
            </tr>
          ))}
          {!d.length && <Empty cols={8} loading={rows.loading} />}
          {d.length > 0 && (
            <tr className="total">
              <td colSpan={3}>Total</td><Money v={sum(d, (r) => r.wip)} /><Money v={sum(d, (r) => r.draft_amount)} />
              <Money v={sum(d, (r) => r.owing)} /><Money v={sum(d, (r) => r.trust_balance)} /><td />
            </tr>
          )}
        </tbody>
      </table>
      <p className="fin-note">
        Shown as at now, not a past date. WIP is posted, unbilled time and disbursements net of write-downs (ex GST).
        Trust covers means the matter's trust balance is at least its WIP plus the amount owing.
      </p>
    </div>
  )
}

export function InvoicesReceiptsReport({ range }: { range: Range }) {
  const inv = useLoad(() => getInvoices(range.from, range.to), [range.from, range.to])
  const rec = useLoad(() => getReceipts(range.from, range.to), [range.from, range.to])
  const iv = inv.data ?? []
  const rc = rec.data ?? []
  const live = iv.filter((r) => r.status === 'posted')
  const exportInvoices = () =>
    downloadCsv(`invoices ${range.from} to ${range.to}.csv`,
      ['Number', 'Date', 'Due', 'Client', 'Matter', 'Fees ex GST', 'Disbursements ex GST', 'GST', 'Total', 'Status'],
      iv.map((r) => [r.number, r.invoice_date, r.due_date, r.client_name, r.matter_number, r.fees_ex_gst, r.disb_ex_gst, r.gst, r.total, r.status]))
  const exportReceipts = () =>
    downloadCsv(`receipts ${range.from} to ${range.to}.csv`,
      ['Date', 'Invoice', 'Client', 'Matter', 'Method', 'Reference', 'Amount'],
      rc.map((r) => [r.paid_on, r.invoice_number, r.client_name, r.matter_number, r.method, r.reference, r.amount]))
  return (
    <>
      <div className="panel">
        <div className="fin-actions">
          <h2>Invoices posted</h2>
          <button type="button" onClick={exportInvoices} disabled={!iv.length}>Export CSV</button>
        </div>
        <ErrorBox error={inv.error} />
        <table className="fin-table">
          <thead>
            <tr>
              <th>Number</th><th>Date</th><th>Client</th><th>Matter</th><th className="num">Fees</th>
              <th className="num">Disbursements</th><th className="num">GST</th><th className="num">Total</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {iv.map((r) => (
              <tr key={r.invoice_id} className={r.status === 'void' ? 'reversed' : ''}>
                <td>{r.number}</td><td>{formatDate(r.invoice_date)}</td><td>{r.client_name}</td>
                <td><MatterLink number={r.matter_number} /></td>
                <Money v={r.fees_ex_gst} /><Money v={r.disb_ex_gst} /><Money v={r.gst} /><Money v={r.total} />
                <td>{r.status}</td>
              </tr>
            ))}
            {!iv.length && <Empty cols={9} loading={inv.loading} />}
            {iv.length > 0 && (
              <tr className="total">
                <td colSpan={4}>Total (excluding void)</td>
                <Money v={sum(live, (r) => r.fees_ex_gst)} /><Money v={sum(live, (r) => r.disb_ex_gst)} />
                <Money v={sum(live, (r) => r.gst)} /><Money v={sum(live, (r) => r.total)} /><td />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <div className="fin-actions">
          <h2>Payments received</h2>
          <button type="button" onClick={exportReceipts} disabled={!rc.length}>Export CSV</button>
        </div>
        <ErrorBox error={rec.error} />
        <table className="fin-table">
          <thead>
            <tr><th>Date</th><th>Invoice</th><th>Client</th><th>Matter</th><th>Method</th><th>Reference</th><th className="num">Amount</th></tr>
          </thead>
          <tbody>
            {rc.map((r) => (
              <tr key={r.payment_id}>
                <td>{formatDate(r.paid_on)}</td><td>{r.invoice_number}</td><td>{r.client_name}</td>
                <td><MatterLink number={r.matter_number} /></td><td>{r.method}</td><td>{r.reference}</td><Money v={r.amount} />
              </tr>
            ))}
            {!rc.length && <Empty cols={7} loading={rec.loading} />}
            {rc.length > 0 && (
              <tr className="total"><td colSpan={6}>Total</td><Money v={sum(rc, (r) => r.amount)} /></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}
