import { Link, useParams } from 'react-router-dom'
import { getBalance, getFirmSettings, getInvoice, listLines, listPayments } from '../lib/billing'
import { ErrorBox, StatusBadge, useLoad } from '../components/common'
import DraftInvoice from '../components/billing/DraftInvoice'
import PostedInvoice from '../components/billing/PostedInvoice'
import '../components/billing/billing.css'

export default function InvoicePage() {
  const { id = '' } = useParams()
  const data = useLoad(async () => {
    const [invoice, lines, payments, balance, firm] = await Promise.all([
      getInvoice(id), listLines(id), listPayments(id), getBalance(id), getFirmSettings(),
    ])
    return { invoice, lines, payments, balance, firm }
  }, [id])

  const reload = async () => {
    await data.reload()
  }
  const d = data.data

  return (
    <>
      <div className="row center no-print" style={{ marginBottom: 12 }}>
        <Link to="/billing">← Billing</Link>
        <h1 style={{ margin: 0 }}>{d ? (d.invoice.number ?? 'Draft invoice') : 'Invoice'}</h1>
        {d && <StatusBadge status={d.invoice.status} />}
      </div>
      <ErrorBox error={data.error} />
      {data.loading && !d && <p className="muted">Loading…</p>}
      {d && d.invoice.status === 'draft' && (
        <DraftInvoice key={d.invoice.id} invoice={d.invoice} lines={d.lines} firm={d.firm} onChanged={reload} />
      )}
      {d && d.invoice.status !== 'draft' && (
        <PostedInvoice
          invoice={d.invoice} lines={d.lines} payments={d.payments} balance={d.balance} firm={d.firm} onChanged={reload}
        />
      )}
    </>
  )
}
