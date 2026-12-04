import type { ReactNode } from 'react'
import { firmDisplayName, type FirmSettings, type InvoiceLine, type InvoiceRow } from '../../lib/billing'
import { formatDate, formatMinutes, formatMoney } from '../../lib/logic'
import './billing.css'

/** The printable tax invoice, with the firm's details from Setup > Firm. A watermark marks drafts and voids. */
export default function InvoiceDocument({
  invoice, lines, firm, watermark, dueDays, children,
}: {
  invoice: InvoiceRow
  lines: InvoiceLine[]
  firm: FirmSettings
  watermark?: 'DRAFT' | 'VOID'
  /** For a draft: the due days that posting would use, to show an indicative due date. */
  dueDays?: number
  /** Extra content under the totals (balance, payments received). */
  children?: ReactNode
}) {
  const isDraft = invoice.status === 'draft'
  const title = isDraft ? 'Draft tax invoice' : invoice.status === 'void' ? 'Tax invoice (VOID)' : 'Tax invoice'
  const bank = firm.bank_account_name || firm.bank_bsb || firm.bank_account_number

  return (
    <div className="tax-invoice print-panel">
      {watermark && <div className={`watermark ${watermark === 'VOID' ? 'void-mark' : 'draft-mark'}`}>{watermark}</div>}
      <div className="ti-head">
        <div>
          <div className="ti-firm">{firmDisplayName(firm)}</div>
          {firm.trading_name && firm.legal_name && firm.legal_name !== firm.trading_name && <div>{firm.legal_name}</div>}
          <div>ABN {firm.abn || '[not set: Setup > Firm]'}</div>
          {firm.address && <div className="pre-line">{firm.address}</div>}
          {(firm.phone || firm.email) && <div>{[firm.phone, firm.email].filter(Boolean).join(' · ')}</div>}
          {firm.website && <div>{firm.website}</div>}
        </div>
        <div>
          <div className="ti-title">{title}</div>
          <div className="ti-right">{invoice.number ?? 'Not yet numbered'}</div>
        </div>
      </div>

      <div className="ti-meta">
        <div>
          <b>{invoice.clients?.name}</b>
          {invoice.clients?.abn && <div>ABN {invoice.clients.abn}</div>}
          {invoice.clients?.address && <div className="pre-line">{invoice.clients.address}</div>}
        </div>
        <div>
          <div>Matter: {invoice.matters?.number} {invoice.matters?.title}</div>
          {isDraft ? (
            <>
              <div>Invoice date: on posting</div>
              {dueDays !== undefined && <div>Due: {dueDays} days after posting</div>}
            </>
          ) : (
            <>
              <div>Invoice date: {formatDate(invoice.invoice_date)}</div>
              <div>Due date: {formatDate(invoice.due_date)}</div>
            </>
          )}
          {(invoice.period_from || invoice.period_to) && (
            <div>Period: {formatDate(invoice.period_from)} to {formatDate(invoice.period_to)}</div>
          )}
        </div>
      </div>

      {invoice.status === 'void' && (
        <div className="error">
          <b>VOID.</b> This invoice has been cancelled. Reason: {invoice.void_reason}
        </div>
      )}

      <table>
        <thead>
          <tr><th>Description</th><th className="num">Time</th><th className="num">Amount ex GST</th><th className="num">GST</th></tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className={l.kind === 'comment' ? 'comment' : ''}>
              <td>{l.description}</td>
              <td className="num">{l.minutes ? formatMinutes(l.minutes) : ''}</td>
              <td className="num">{l.kind === 'comment' ? '' : formatMoney(l.amount_ex_gst)}</td>
              <td className="num">{l.kind === 'comment' ? '' : l.gst_rate > 0 ? 'GST' : 'Free'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ti-totals">
        <div><span>Professional fees</span><span>{formatMoney(invoice.fees_ex_gst)}</span></div>
        <div><span>Disbursements</span><span>{formatMoney(invoice.disb_ex_gst)}</span></div>
        <div><span>GST</span><span>{formatMoney(invoice.gst)}</span></div>
        <div className="grand"><span>Total (incl. GST)</span><span>{formatMoney(invoice.total)}</span></div>
        {children}
      </div>

      {invoice.notes && <p className="pre-line ti-notes">{invoice.notes}</p>}

      {(firm.payment_terms || bank) && (
        <div className="ti-pay">
          {firm.payment_terms && <p className="pre-line">{firm.payment_terms}</p>}
          {bank && (
            <div>
              <b>Payment by EFT</b>
              {firm.bank_account_name && <div>Account name: {firm.bank_account_name}</div>}
              {firm.bank_bsb && <div>BSB: {firm.bank_bsb}</div>}
              {firm.bank_account_number && <div>Account number: {firm.bank_account_number}</div>}
              <div>Reference: {invoice.number ?? 'the invoice number'}</div>
            </div>
          )}
        </div>
      )}
      {firm.invoice_footer && <div className="ti-footer pre-line">{firm.invoice_footer}</div>}
    </div>
  )
}
