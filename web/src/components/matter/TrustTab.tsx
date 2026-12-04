import type { Matter } from '../../lib/db'
import { listMatterLedger } from '../../lib/db'
import { formatDate, formatMoney } from '../../lib/logic'
import { getReversalMarks } from '../../lib/matter'
import { ErrorBox, useLoad } from '../common'
import './matter.css'

export default function TrustTab({ matter: m }: { matter: Matter }) {
  const ledger = useLoad(() => listMatterLedger(m.id), [m.id])
  const marks = useLoad(() => getReversalMarks(m.id), [m.id])
  const rows = ledger.data ?? []
  return (
    <div className="m-wrap">
      <ErrorBox error={ledger.error ?? marks.error} />
      <table>
        <thead>
          <tr>
            <th>Date</th><th>No.</th><th>Type</th><th>Receipt</th><th>Details</th>
            <th className="num">Amount</th><th className="num">Balance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isReversal = r.kind === 'reversal' || !!marks.data?.reversal.has(r.txn_no)
            const wasReversed = !!marks.data?.reversed.has(r.txn_no)
            return (
              <tr key={`${r.account_id}-${r.txn_no}`} className={isReversal ? 'reversal' : wasReversed ? 'reversed-row' : ''}>
                <td>{formatDate(r.txn_date)}</td>
                <td>{r.txn_no}</td>
                <td>
                  {r.kind.replace(/_/g, ' ')}
                  {isReversal && <span className="m-chip amber" style={{ marginLeft: 6 }}>Reversal</span>}
                  {wasReversed && <span className="m-chip orange" style={{ marginLeft: 6 }}>Reversed</span>}
                </td>
                <td>{r.receipt_no}</td>
                <td>{r.counterparty}: {r.description}{r.authority_ref ? ` (authority ${r.authority_ref})` : ''}</td>
                <td className="num">{formatMoney(r.amount)}</td>
                <td className="num">{formatMoney(r.balance)}</td>
              </tr>
            )
          })}
          {!rows.length && <tr><td colSpan={7} className="muted">No trust transactions for this matter.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
