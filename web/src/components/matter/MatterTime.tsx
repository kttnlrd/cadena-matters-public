import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { Matter } from '../../lib/db'
import { formatDate, formatMinutes, formatMoney } from '../../lib/logic'
import {
  actionSets, deleteDraftTime, isUnbilled, listMatterTimeEntries, moveTimeEntries, postDraftTime, rangeTick,
  revertTimeToDraft, timeTotals, whyLocked, type MatterTimeEntry, type TimeActor,
} from '../../lib/matter'
import { canBill, usePerms } from '../../lib/perms'
import { listWorkTypes, patchEntry } from '../../lib/timesheet'
import { ErrorBox, MatterSelect, StatusBadge, errText, useLoad, useStaff } from '../common'
import { AddTimeForm, EditRow, useTimeChanged } from '../TimeEntries'
import './matter.css'

type Filter = 'unbilled' | 'all'
type Pending = 'move' | 'revert' | 'delete' | null
const FILTER_KEY = 'cm.matterTimeFilter'
const plural = (n: number) => `${n} entr${n === 1 ? 'y' : 'ies'}`
const hrs = (m: number) => formatMinutes(m)

/**
 * The matter's time entries, as CadenaX's matter view: Unbilled / All, tick boxes with
 * shift-click ranges, totals for the ticked set, and Move / Revert / Post / Delete on the
 * ticked entries from the toolbar or a right-click menu. Confirmations are inline.
 */
export default function MatterTime({ matter: m, onChanged }: { matter: Matter; onChanged: () => void }) {
  const staff = useStaff()
  const perms = usePerms()
  const actor: TimeActor = { staffId: staff.id, othersTime: perms.others_time, billPrepare: canBill(perms, 'prepare') }
  const time = useLoad(() => listMatterTimeEntries(m.id), [m.id])
  const types = useLoad(listWorkTypes, []).data ?? []
  useTimeChanged(() => void time.reload())

  const [filter, setFilterState] = useState<Filter>(() => (localStorage.getItem(FILTER_KEY) === 'all' ? 'all' : 'unbilled'))
  const [tickedRaw, setTicked] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [target, setTarget] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)

  const all = time.data ?? []
  const rows = filter === 'all' ? all : all.filter(isUnbilled)
  const selectable = new Set(rows.filter((e) => !whyLocked(e, actor)).map((e) => e.id))
  // Only ticks on rows that are showing and may be changed count, so nothing ticked is out of sight.
  const ticked = rows.filter((e) => tickedRaw.has(e.id) && selectable.has(e.id))
  const tickedIds = new Set(ticked.map((e) => e.id))
  const sets = actionSets(ticked, actor)
  const tk = timeTotals(ticked)
  const shown = timeTotals(rows)
  const hidden = all.length - rows.length
  const allOn = selectable.size > 0 && [...selectable].every((id) => tickedIds.has(id))

  const setFilter = (f: Filter) => {
    setFilterState(f)
    localStorage.setItem(FILTER_KEY, f)
  }

  function tick(id: string, on: boolean, shift: boolean) {
    setTicked(rangeTick(rows.map((e) => e.id), selectable, tickedIds, shift ? anchor : null, id, on))
    setAnchor(id)
    setDone(null)
  }

  async function run(fn: () => Promise<string>) {
    setError(null)
    setDone(null)
    setBusy(true)
    try {
      const msg = await fn()
      setTicked(new Set())
      setPending(null)
      setEditing(null)
      setDone(msg)
      await time.reload()
      onChanged()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  const doMove = () => run(async () => {
    const n = await moveTimeEntries(sets.move.map((e) => e.id), target)
    return `Moved ${plural(n)} to the other matter.`
  })
  const doRevert = () => run(async () => {
    const n = await revertTimeToDraft(sets.revert.map((e) => e.id))
    return `Returned ${plural(n)} to draft.`
  })
  const doPost = () => run(async () => {
    await postDraftTime(sets.post.map((e) => e.id))
    return `Posted ${plural(sets.post.length)}.`
  })
  const doDelete = () => run(async () => {
    await deleteDraftTime(sets.remove.map((e) => e.id))
    return `Deleted ${plural(sets.remove.length)}.`
  })

  function openMenu(ev: MouseEvent, e: MatterTimeEntry) {
    ev.preventDefault()
    if (selectable.has(e.id) && !tickedIds.has(e.id)) {
      setTicked(new Set([e.id]))
      setAnchor(e.id)
    }
    setMenu({ x: ev.clientX, y: ev.clientY, id: e.id })
  }

  const cols = 10
  return (
    <>
      <AddTimeForm staffId={staff.id} matterId={m.id} onAdded={() => { void time.reload(); onChanged() }} />
      <div className="m-toolbar">
        <div className="m-seg" role="group" aria-label="Show">
          <button type="button" className={filter === 'unbilled' ? 'on' : ''} onClick={() => setFilter('unbilled')}>Unbilled</button>
          <button type="button" className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
        </div>
        <span className="m-spacer" />
        <span className="muted">
          {ticked.length ? `${plural(tk.count)} ticked · ${hrs(tk.minutes)} h · ${formatMoney(tk.amount)}` : 'Tick entries to move, revert, post or delete them'}
        </span>
        <button type="button" disabled={!sets.move.length || busy} onClick={() => setPending('move')} title="Move the ticked entries to another matter">
          Move to matter…
        </button>
        <button type="button" disabled={!sets.revert.length || busy} onClick={() => setPending('revert')} title="Return ticked posted, unbilled entries to draft">
          Revert to draft{sets.revert.length && sets.revert.length !== ticked.length ? ` (${sets.revert.length})` : ''}
        </button>
        <button type="button" disabled={!sets.post.length || busy} onClick={() => void doPost()} title="Post the ticked drafts">
          Post{sets.post.length && sets.post.length !== ticked.length ? ` (${sets.post.length})` : ''}
        </button>
        <button type="button" className="danger" disabled={!sets.remove.length || busy} onClick={() => setPending('delete')} title="Delete the ticked drafts">
          Delete{sets.remove.length && sets.remove.length !== ticked.length ? ` (${sets.remove.length})` : ''}
        </button>
      </div>

      {pending === 'move' && (
        <div className="m-confirm">
          <span>Move {plural(sets.move.length)} ({hrs(timeTotals(sets.move).minutes)} h) to</span>
          <span className="grow"><MatterSelect value={target} onChange={setTarget} exclude={m.id} /></span>
          <button type="button" className="primary" disabled={!target || !sets.move.length || busy} onClick={() => void doMove()}>Move</button>
          <button type="button" onClick={() => setPending(null)}>Cancel</button>
          <span className="muted m-confirm-note">The rate changes only if the other matter has its own rate for the person.</span>
        </div>
      )}
      {pending === 'revert' && (
        <div className="m-confirm">
          <span>Return {plural(sets.revert.length)} to draft? They leave unbilled WIP until posted again.</span>
          <button type="button" className="primary" disabled={busy} onClick={() => void doRevert()}>Revert to draft</button>
          <button type="button" onClick={() => setPending(null)}>Cancel</button>
        </div>
      )}
      {pending === 'delete' && (
        <div className="m-confirm">
          <span className="bad">Delete {plural(sets.remove.length)}? This can&apos;t be undone.</span>
          <button type="button" className="danger" disabled={busy} onClick={() => void doDelete()}>Delete</button>
          <button type="button" onClick={() => setPending(null)}>Cancel</button>
        </div>
      )}
      <ErrorBox error={error ?? time.error} />
      {done && <div className="m-done">{done}</div>}

      {time.loading && !time.data ? (
        <div className="muted">Loading time entries…</div>
      ) : rows.length ? (
        <div className="m-wrap">
          <table className="m-time">
            <thead>
              <tr>
                <th className="m-cb">
                  <input
                    type="checkbox"
                    aria-label="Tick all"
                    title="Tick every entry that can be changed"
                    checked={allOn}
                    disabled={!selectable.size}
                    onChange={() => setTicked(allOn ? new Set() : new Set(selectable))}
                  />
                </th>
                <th>Date</th><th>By</th><th>Work type</th><th>Narrative</th>
                <th className="num">Hours</th><th className="num">Rate</th>
                <th className="num" title="Totals count billable time only">Amount</th><th>Status</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                if (editing === e.id) {
                  return (
                    <EditRow
                      key={e.id}
                      entry={e}
                      cols={cols}
                      types={types}
                      onCancel={() => setEditing(null)}
                      onSave={(patch) => void run(async () => { await patchEntry(e.id, patch); return 'Saved.' })}
                    />
                  )
                }
                const why = whyLocked(e, actor)
                const on = tickedIds.has(e.id)
                return (
                  <tr
                    key={e.id}
                    className={`${why ? 'off' : 'tick'}${on ? ' on' : ''}`}
                    title={why ?? undefined}
                    onContextMenu={(ev) => openMenu(ev, e)}
                    onClick={(ev) => {
                      if (why || (ev.target as HTMLElement).closest('button, input, a')) return
                      if (ev.shiftKey) window.getSelection()?.removeAllRanges()
                      tick(e.id, !on, ev.shiftKey)
                    }}
                  >
                    <td className="m-cb">
                      <input
                        type="checkbox"
                        aria-label="Tick this entry"
                        checked={on}
                        disabled={!!why}
                        title={why ?? 'Shift-click ticks a range'}
                        onChange={() => {}}
                        onClick={(ev) => tick(e.id, ev.currentTarget.checked, ev.shiftKey)}
                      />
                    </td>
                    <td className="nw">{formatDate(e.work_date)}</td>
                    <td className="nw" title={e.staff?.display_name}>
                      {e.staff?.initials}{e.staff_id === staff.id && <span className="muted"> (you)</span>}
                    </td>
                    <td className="nw" title={types.find((w) => w.code === e.work_type)?.name}>{e.work_type ?? ''}</td>
                    <td className="m-narr">{e.narration || <span className="muted">No narrative</span>}</td>
                    <td className="num">{hrs(e.minutes)}</td>
                    <td className="num">{formatMoney(e.rate)}</td>
                    <td className="num">
                      {formatMoney(e.amount)}
                      {!e.billable && <div className="muted m-small">not billable</div>}
                    </td>
                    <td className="nw">
                      <StatusBadge status={e.status} />
                      {e.invoice_id && e.status === 'posted' && <div className="muted m-small">on a draft invoice</div>}
                    </td>
                    <td className="nw">
                      {e.status === 'draft' && !why && (
                        <button type="button" className="link" onClick={() => setEditing(e.id)}>Edit</button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              {ticked.length > 0 && (
                <tr className="total m-sel">
                  <td /><td colSpan={4}>Ticked: {plural(tk.count)}</td>
                  <td className="num">{hrs(tk.minutes)}</td><td />
                  <td className="num">{formatMoney(tk.amount)}</td><td colSpan={2} />
                </tr>
              )}
              <tr className="total">
                <td /><td colSpan={4}>{filter === 'all' ? 'All' : 'Unbilled'}: {plural(shown.count)}</td>
                <td className="num">{hrs(shown.minutes)}</td><td />
                <td className="num">{formatMoney(shown.amount)}</td><td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <div className="muted">{filter === 'all' ? 'No time is recorded on this matter.' : 'No unbilled time on this matter.'}</div>
      )}
      {hidden > 0 && filter === 'unbilled' && (
        <div className="muted m-small" style={{ marginTop: 6 }}>
          {plural(hidden)} billed or written off not shown: choose All to see them.
        </div>
      )}

      {menu && (
        <RowMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={(() => {
            const e = all.find((x) => x.id === menu.id)
            const why = e ? whyLocked(e, actor) : 'Not found'
            const many = ticked.length > 1
            // a locked row offers nothing, whatever else is ticked
            const reason = (ok: boolean, own: string) => (why ? why : ok ? undefined : own)
            const off = (ok: boolean) => !!why || !ok
            return [
              { label: many ? `Move ${ticked.length} ticked to matter…` : 'Move to matter…', disabled: off(!!sets.move.length), title: reason(!!sets.move.length, ''), act: () => setPending('move') },
              { label: many ? 'Revert ticked to draft' : 'Revert to draft', disabled: off(!!sets.revert.length), title: reason(!!sets.revert.length, 'Only posted, unbilled time can be reverted.'), act: () => setPending('revert') },
              { label: many ? 'Post ticked' : 'Post', disabled: off(!!sets.post.length), title: reason(!!sets.post.length, 'Only drafts can be posted.'), act: () => void doPost() },
              { label: many ? 'Delete ticked…' : 'Delete…', disabled: off(!!sets.remove.length), title: reason(!!sets.remove.length, 'Only drafts can be deleted.'), act: () => setPending('delete'), danger: true },
              { label: 'Edit', disabled: off(!!(e && e.status === 'draft')), title: reason(!!(e && e.status === 'draft' && !why), 'Only drafts can be edited.'), act: () => setEditing(menu.id) },
            ]
          })()}
        />
      )}
    </>
  )
}

interface MenuItem {
  label: string
  disabled?: boolean
  title?: string
  danger?: boolean
  act: () => void
}

function RowMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  useEffect(() => {
    const el = ref.current
    if (el) {
      const r = el.getBoundingClientRect()
      setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) })
      el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    }
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    window.addEventListener('scroll', onClose, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('resize', onClose)
    }
  }, [x, y, onClose])
  return (
    <div ref={ref} className="m-menu" role="menu" style={{ left: pos.x, top: pos.y }}>
      {items.map((i) => (
        <button
          key={i.label}
          type="button"
          role="menuitem"
          className={i.danger ? 'danger' : ''}
          disabled={i.disabled}
          title={i.title}
          onClick={() => {
            onClose()
            i.act()
          }}
        >
          {i.label}
        </button>
      ))}
    </div>
  )
}
