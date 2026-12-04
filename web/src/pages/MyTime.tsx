import { useEffect, useMemo, useState } from 'react'
import { listMatters, type Matter } from '../lib/db'
import { addDays, formatDate, formatMinutes, toIsoDate, weekStart } from '../lib/logic'
import {
  DEFAULT_ZOOM, clampZoom, listEntriesInRange, listRecentMatterIds, listWorkTypes, loadPref, periodDays,
  savePref, stepZoom, totals, type LayoutMode, type ViewMode,
} from '../lib/timesheet'
import { ErrorBox, useLoad, useStaff } from '../components/common'
import { TimeList, useTimeChanged } from '../components/TimeEntries'
import EntryForm, { type EntryTarget } from '../components/timesheet/EntryForm'
import QuickPanel from '../components/timesheet/QuickPanel'
import TimeGrid from '../components/timesheet/TimeGrid'
import '../components/timesheet/timesheet.css'

const START_OPTIONS = [360, 420, 450, 480, 510, 540, 570, 600]

export default function MyTime() {
  const staff = useStaff()
  const [anchor, setAnchor] = useState(toIsoDate(new Date()))
  const [mode, setMode] = useState<ViewMode>(() => loadPref<ViewMode>('mode', 'week'))
  const [layout, setLayout] = useState<LayoutMode>(() => loadPref<LayoutMode>('layout', 'grid'))
  const [zoom, setZoom] = useState(() => clampZoom(loadPref('zoom', DEFAULT_ZOOM)))
  const [quick, setQuick] = useState(() => loadPref('quick', true))
  const [dayStart, setDayStart] = useState(() => loadPref('dayStart', 510))
  const [target, setTarget] = useState<EntryTarget | null>(null)

  useEffect(() => savePref('mode', mode), [mode])
  useEffect(() => savePref('layout', layout), [layout])
  useEffect(() => savePref('zoom', zoom), [zoom])
  useEffect(() => savePref('quick', quick), [quick])
  useEffect(() => savePref('dayStart', dayStart), [dayStart])

  const wk = weekStart(anchor)
  const days = useMemo(() => periodDays(anchor, mode, wk), [anchor, mode, wk])
  const from = days[0]
  const to = days[days.length - 1]

  const entries = useLoad(() => listEntriesInRange(staff.id, from, to), [staff.id, from, to])
  const matters = useLoad<Matter[]>(listMatters, [])
  const recent = useLoad(() => listRecentMatterIds(staff.id), [staff.id])
  const workTypes = useLoad(listWorkTypes, [])

  const reloadAll = () => {
    void entries.reload()
    void recent.reload()
  }
  useTimeChanged(reloadAll)

  const list = entries.data ?? []
  const sum = totals(list)
  const step = mode === 'day' ? 1 : 7
  const range = mode === 'day' ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`

  function done() {
    setTarget(null)
    reloadAll()
  }

  return (
    <>
      <div className="ts-bar">
        <h1>Timesheet</h1>
        <button className="sq" aria-label="Previous" title="Previous" onClick={() => setAnchor(addDays(anchor, -step))}>&lsaquo;</button>
        <button className="sq" aria-label="Next" title="Next" onClick={() => setAnchor(addDays(anchor, step))}>&rsaquo;</button>
        <button onClick={() => setAnchor(toIsoDate(new Date()))}>Today</button>
        <span className="ts-range">{range}</span>
        <span className="grow" style={{ minWidth: 0 }} />
        <span className="ts-sum">
          <b>{formatMinutes(sum.total)}</b> total, <b>{formatMinutes(sum.chargeable)}</b> chargeable
        </span>
        <span className="ts-seg" role="group" aria-label="Period">
          <button className={mode === 'day' ? 'on' : ''} onClick={() => setMode('day')}>Day</button>
          <button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>Week</button>
        </span>
        <span className="ts-seg" role="group" aria-label="Layout">
          <button className={layout === 'grid' ? 'on' : ''} onClick={() => setLayout('grid')}>Timesheet</button>
          <button className={layout === 'list' ? 'on' : ''} onClick={() => setLayout('list')}>List</button>
        </span>
        {layout === 'grid' && (
          <>
            <span className="ts-seg" role="group" aria-label="Zoom">
              <button className="sq" aria-label="Zoom out" title="Zoom out (Ctrl + wheel)" onClick={() => setZoom(stepZoom(zoom, -1))}>&minus;</button>
              <button className="sq" aria-label="Zoom in" title="Zoom in (Ctrl + wheel)" onClick={() => setZoom(stepZoom(zoom, 1))}>+</button>
            </span>
            <select aria-label="Day starts at" title="Day starts at" value={dayStart} onChange={(e) => setDayStart(Number(e.target.value))}>
              {START_OPTIONS.map((m) => (
                <option key={m} value={m}>Starts {Math.floor(m / 60)}:{String(m % 60).padStart(2, '0')}</option>
              ))}
            </select>
          </>
        )}
        <button className={quick ? 'on-toggle' : ''} aria-pressed={quick} onClick={() => setQuick(!quick)}>
          {quick ? 'Hide matters' : 'Show matters'}
        </button>
        <button className="primary" onClick={() => setTarget({ date: days.includes(toIsoDate(new Date())) ? toIsoDate(new Date()) : from })}>
          New entry
        </button>
      </div>

      <ErrorBox error={entries.error ?? matters.error ?? workTypes.error} />
      {target && (
        <EntryForm
          key={(target.entry?.id ?? 'new') + target.date + (target.matterId ?? '') + (target.minutes ?? '')}
          target={target}
          staffId={staff.id}
          matters={matters.data ?? []}
          workTypes={workTypes.data ?? []}
          onDone={done}
          onCancel={() => setTarget(null)}
        />
      )}

      <div className="ts-layout">
        {quick && (
          <QuickPanel
            matters={matters.data ?? []}
            recentIds={recent.data ?? []}
            onPick={(id) => setTarget((t) => ({
              date: t && !t.entry ? t.date : days.includes(toIsoDate(new Date())) ? toIsoDate(new Date()) : from,
              minutes: t && !t.entry ? t.minutes : undefined,
              matterId: id,
            }))}
          />
        )}
        <div className="ts-main">
          {layout === 'grid' ? (
            <TimeGrid
              days={days}
              entries={list}
              zoom={zoom}
              dayStartMin={dayStart}
              selectedId={target?.entry?.id}
              onNewEntry={(date, minutes) => setTarget({ date, minutes })}
              onOpenEntry={(entry) => setTarget({ entry, date: entry.work_date })}
              onZoomWheel={(dir) => setZoom((z) => stepZoom(z, dir))}
            />
          ) : (
            <TimeList entries={list} showMatter groupByDay onChanged={reloadAll} />
          )}
        </div>
      </div>
    </>
  )
}
