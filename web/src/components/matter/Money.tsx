import { Link } from 'react-router-dom'
import { formatDate, formatMoney } from '../../lib/logic'
import type { MatterInvoice, MatterPayment } from '../../lib/matter'
import { StatusBadge } from '../common'
import './matter.css'

function invoiceState(i: MatterInvoice, today: string): { label: string; cls?: string } {
  if (i.status !== 'posted') return { label: i.status }
  if (Math.abs(i.owing) < 0.005) return { label: 'Paid', cls: 'ok' }
  if (i.paid > 0.005) return { label: 'Part paid' }
  if (i.due_date && i.due_date < today) return { label: 'Overdue', cls: 'bad' }
  return { label: 'Unpaid' }
}

export function InvoicesTable({ rows, today, linkable }: { rows: MatterInvoice[]; today: string; linkable: boolean }) {
  if (!rows.length) return <div className="muted">No invoices on this matter.</div>
  return (
    <div className="m-wrap">
      <table>
        <thead>
          <tr>
            <th>Date</th><th>Invoice</th><th className="num">Fees</th><th className="num">Disbursements</th>
            <th className="num">Total</th><th className="num">Paid</th><th className="num">Outstanding</th>
            <th>Due</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => {
            const st = invoiceState(i, today)
            const name = i.number ?? 'Draft'
            return (
              <tr key={i.id} className={i.status === 'void' ? 'reversed-row' : ''}>
                <td className="nw">{formatDate(i.invoice_date ?? i.created_at)}</td>
                <td className="nw">{linkable ? <Link to={`/billing/invoices/${i.id}`}>{name}</Link> : name}</td>
                <td className="num">{formatMoney(i.fees_ex_gst)}</td>
                <td className="num">{formatMoney(i.disb_ex_gst)}</td>
                <td className="num">{formatMoney(i.total)}</td>
                <td className="num">{i.paid ? formatMoney(i.paid) : ''}</td>
                <td className="num">{i.owing ? <b>{formatMoney(i.owing)}</b> : ''}</td>
                <td className="nw">{formatDate(i.due_date)}</td>
                <td className="nw" title={i.void_reason ?? undefined}>
                  {i.status === 'posted' ? <span className={st.cls}>{st.label}</span> : <StatusBadge status={i.status} />}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

const METHOD: Record<string, string> = { eft: 'EFT', card: 'Card', bpay: 'BPAY', cheque: 'Cheque', trust: 'From trust', other: 'Other' }

export function PaymentsTable({ rows }: { rows: MatterPayment[] }) {
  if (!rows.length) return <div className="muted">No payments received on this matter.</div>
  const total = rows.reduce((s, p) => s + p.amount, 0)
  return (
    <div className="m-wrap">
      <table>
        <thead>
          <tr><th>Date</th><th>Invoice</th><th>Method</th><th>Reference</th><th className="num">Amount</th></tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td className="nw">{formatDate(p.paid_on)}</td>
              <td className="nw">{p.invoice_number}</td>
              <td>{METHOD[p.method] ?? p.method}</td>
              <td>{p.reference}</td>
              <td className="num">{formatMoney(p.amount)}</td>
            </tr>
          ))}
          {rows.length > 1 && (
            <tr className="total"><td colSpan={4}>Total</td><td className="num">{formatMoney(total)}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
