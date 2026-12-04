import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { getMatter } from '../lib/db'
import { formatDate, formatMoney, matterFolderUrl, toIsoDate } from '../lib/logic'
import {
  getMatterSummary, getMatterTiles, listMatterInvoiceBalances, listMatterPayments, listWorkTypeOptions, type MatterWithType,
} from '../lib/matter'
import { canBill, usePerms } from '../lib/perms'
import { ErrorBox, StatusBadge, useLoad } from '../components/common'
import { useTimeChanged } from '../components/TimeEntries'
import DocumentsTab from '../components/DocumentsTab'
import Disbursements from '../components/Disbursements'
import MatterBilling from '../components/MatterBilling'
import Details from '../components/matter/Details'
import MatterTime from '../components/matter/MatterTime'
import { InvoicesTable, PaymentsTable } from '../components/matter/Money'
import { Section, SectionNav, useSections } from '../components/matter/Section'
import { TimeBreakdown, Tiles } from '../components/matter/Summary'
import TrustTab from '../components/matter/TrustTab'
import '../components/matter/matter.css'

const BASIS = { hourly: 'Hourly', fixed: 'Fixed fee', capped: 'Capped fee' }

// CadenaX order: time, then the money; our extras (disbursements, billing, documents, details) fold away.
const SECTIONS = [
  { id: 'time', label: 'Time' },
  { id: 'breakdown', label: 'Time summary' },
  { id: 'disbursements', label: 'Disbursements' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'payments', label: 'Payments' },
  { id: 'trust', label: 'Trust' },
  { id: 'billing', label: 'Bill' },
  { id: 'documents', label: 'Documents' },
  { id: 'details', label: 'Details' },
]
const DEFAULT_OPEN: Record<string, boolean> = {
  time: true, breakdown: false, disbursements: true, invoices: true, payments: true, trust: true,
  billing: false, documents: false, details: false,
}

export default function MatterPage() {
  const { number = '' } = useParams()
  const matter = useLoad(() => getMatter(number), [number])
  const m = matter.data as MatterWithType | null
  if (matter.loading && !m) return <div className="muted">Loading…</div>
  if (matter.error) return <ErrorBox error={matter.error} />
  if (!m) return <div className="notice">Matter {number} not found.</div>
  return <MatterView key={m.id} m={m} reload={() => void matter.reload()} />
}

function MatterView({ m, reload }: { m: MatterWithType; reload: () => void }) {
  const perms = usePerms()
  const today = toIsoDate(new Date())
  const [tick, setTick] = useState(0)
  const bump = () => setTick((t) => t + 1)
  useTimeChanged(bump)
  const sec = useSections(DEFAULT_OPEN)
  const tiles = useLoad(() => getMatterTiles(m.id, today), [m.id, tick])
  const types = useLoad(listWorkTypeOptions, [])
  // Money sections load after the tiles, each on its own, as CadenaX's matter view does.
  const invoices = useLoad(() => listMatterInvoiceBalances(m.id), [m.id, tick])
  const payments = useLoad(() => listMatterPayments(m.id), [m.id, tick])

  const workType = m.work_type ? (types.data?.find((w) => w.code === m.work_type)?.name ?? m.work_type) : null
  const t = tiles.data
  const sub = [
    `${m.clients?.number ?? ''} ${m.clients?.name ?? ''}`.trim(),
    `Responsible: ${m.responsible?.display_name ?? 'none'}`,
    workType && `Work type: ${workType}`,
    `Opened ${formatDate(m.opened_on)}`,
    m.closed_on && `Closed ${formatDate(m.closed_on)}`,
    BASIS[m.billing_basis] + (m.billing_basis !== 'hourly' && m.fee_amount !== null ? ` ${formatMoney(m.fee_amount)}` : ''),
  ].filter(Boolean)
  const p = (id: string) => ({ open: sec.isOpen(id), onOpen: (o: boolean) => sec.setOpen(id, o) })
  const posted = (invoices.data ?? []).filter((i) => i.status === 'posted')

  return (
    <div className="m-view">
      <div className="panel m-head">
        <div className="m-head-ttl">
          <h1>
            {m.number} <span className="m-head-desc">{m.title}</span>
          </h1>
          <div className="m-sub">
            {sub.map((s, i) => <span key={i}>{s}</span>)}
            <StatusBadge status={m.status} />
          </div>
        </div>
        <div className="m-head-actions">
          <button type="button" onClick={() => sec.goTo('billing')} title="This matter's billing: write-downs and draft invoices">Bill</button>
          <a className="btn" href={matterFolderUrl(m)} target="_blank" rel="noreferrer">Open in SharePoint</a>
          <button type="button" disabled title="Structure diagrams come in a later release">Structures</button>
        </div>
      </div>

      <ErrorBox error={tiles.error} />
      <Tiles matter={m} t={t} />
      <SectionNav items={SECTIONS} onGo={sec.goTo} />

      <Section id="time" title="Time entries" {...p('time')}>
        <MatterTime matter={m} onChanged={bump} />
      </Section>
      <Section id="breakdown" title="Time summary" sub="by person and work type" {...p('breakdown')}>
        <TimeBreakdown matterId={m.id} tick={tick} />
      </Section>
      <Section id="disbursements" title="Disbursements" {...p('disbursements')}>
        <Disbursements matter={m} onChanged={bump} />
      </Section>
      <Section
        id="invoices"
        title="Invoices"
        sub={invoices.data ? `${invoices.data.length} · ${formatMoney(posted.reduce((s, i) => s + i.owing, 0))} outstanding` : 'loading…'}
        {...p('invoices')}
      >
        <ErrorBox error={invoices.error} />
        {invoices.data ? (
          <InvoicesTable rows={invoices.data} today={today} linkable={canBill(perms, 'read')} />
        ) : (
          <div className="muted">Loading invoices…</div>
        )}
      </Section>
      <Section
        id="payments"
        title="Payments received"
        sub={payments.data ? `${payments.data.length} · ${formatMoney(payments.data.reduce((s, x) => s + x.amount, 0))}` : 'loading…'}
        {...p('payments')}
      >
        <ErrorBox error={payments.error} />
        {payments.data ? <PaymentsTable rows={payments.data} /> : <div className="muted">Loading payments…</div>}
      </Section>
      <Section id="trust" title="Trust ledger" sub={t ? `${formatMoney(t.trustHeld)} held` : undefined} {...p('trust')}>
        <TrustTab matter={m} />
      </Section>
      <Section id="billing" title="Bill" sub="unbilled WIP, write-downs, draft invoices" {...p('billing')}>
        <MatterBilling matter={m} key={tick} />
      </Section>
      <Section id="documents" title="Documents" {...p('documents')}>
        <DocumentsTab matter={m} onLinked={reload} />
      </Section>
      <Section id="details" title="Details" sub="edit title, status, responsible, billing basis, estimate" {...p('details')}>
        <DetailsSection m={m} tick={tick} onSaved={() => { reload(); bump() }} />
      </Section>
    </div>
  )
}

function DetailsSection({ m, tick, onSaved }: { m: MatterWithType; tick: number; onSaved: () => void }) {
  const summary = useLoad(() => getMatterSummary(m.id), [m.id, tick])
  return (
    <>
      <ErrorBox error={summary.error} />
      <Details matter={m} summary={summary.data} onSaved={onSaved} />
    </>
  )
}
