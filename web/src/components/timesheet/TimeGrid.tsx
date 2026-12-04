import { useEffect, useMemo, useRef, useState } from 'react'
import { formatMinutes, toIsoDate } from '../../lib/logic'
import {
  clockLabel, dayLabel, gridHours, layoutDay, totals, type TsEntry,
} from '../../lib/timesheet'

/** Calendar grid: one column per day, entries stacked from the day start (no start times are stored). */
export default function TimeGrid({
  days, entries, zoom, dayStartMin, selectedId, onNewEntry, onOpenEntry, onZoomWheel,
}: {
  days: string[]
  entries: TsEntry[]
  zoom: number
  dayStartMin: number
  selectedId?: string
  /** minutes is set when the user dragged out a block; a plain click leaves it undefined. */
  onNewEntry: (date: string, minutes?: number) => void
  onOpenEntry: (e: TsEntry) => void
  onZoomWheel: (dir: 1 | -1) => void
}) {
  const byDay = useMemo(() => {
    const m = new Map<string, TsEntry[]>()
    for (const d of days) m.set(d, [])
    for (const e of entries) m.get(e.work_date)?.push(e)
    return m
  }, [days, entries])

  const maxMins = Math.max(0, ...days.map((d) => totals(byDay.get(d) ?? []).total))
  const { from, to } = gridHours(dayStartMin, maxMins)
  const gridStart = from * 60
  const height = (to - from) * zoom
  const hours = Array.from({ length: to - from }, (_, i) => from + i)
  const today = toIsoDate(new Date())

  // Drag on empty space to size a new entry; snaps to 6 minutes.
  const [drag, setDrag] = useState<{ day: string; y0: number; y1: number } | null>(null)
  const snap = (px: number) => Math.round((Math.abs(px) / zoom) * 10) * 6
  const relY = (ev: { clientY: number; currentTarget: Element }) => ev.clientY - ev.currentTarget.getBoundingClientRect().top

  const ref = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(onZoomWheel)
  zoomRef.current = onZoomWheel
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // Native listener: React's onWheel is passive and cannot stop the browser's own page zoom.
    const h = (e: globalThis.WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomRef.current(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  }, [])

  return (
    <div className="ts-grid" ref={ref}>
      <div className="ts-head">
        <div className="ts-gutter" />
        {days.map((d) => {
          const t = totals(byDay.get(d) ?? [])
          return (
            <div key={d} className={'ts-dayhead' + (d === today ? ' today' : '')}>
              <span>{dayLabel(d)}</span>
              <b>{t.total ? formatMinutes(t.total) : '-'}</b>
            </div>
          )
        })}
      </div>
      <div className="ts-body" style={{ height }}>
        <div className="ts-gutter">
          {hours.map((h) => (
            <div key={h} className="ts-hour" style={{ height: zoom }}>{clockLabel(h * 60)}</div>
          ))}
        </div>
        {days.map((d) => {
          const list = byDay.get(d) ?? []
          const blocks = layoutDay(list, dayStartMin, gridStart, zoom)
          return (
            <div
              key={d}
              className={'ts-col' + (d === today ? ' today' : '')}
              style={{ backgroundSize: `100% ${zoom}px` }}
              title="Click or drag on empty space to add an entry"
              onMouseDown={(ev) => {
                if (ev.button !== 0 || ev.target !== ev.currentTarget) return
                ev.preventDefault()
                const y = relY(ev)
                setDrag({ day: d, y0: y, y1: y })
              }}
              onMouseMove={(ev) => {
                if (drag?.day === d) setDrag({ ...drag, y1: relY(ev) })
              }}
              onMouseUp={() => {
                if (drag?.day !== d) return
                const mins = snap(drag.y1 - drag.y0)
                setDrag(null)
                onNewEntry(d, mins >= 6 ? mins : undefined)
              }}
              onMouseLeave={() => { if (drag?.day === d) setDrag(null) }}
            >
              {drag?.day === d && Math.abs(drag.y1 - drag.y0) > 4 && (
                <div
                  className="ts-drag"
                  style={{ top: Math.min(drag.y0, drag.y1), height: Math.abs(drag.y1 - drag.y0) }}
                >
                  {formatMinutes(Math.max(6, snap(drag.y1 - drag.y0)))}
                </div>
              )}
              {list.map((e, i) => {
                const b = blocks[i]
                return (
                  <button
                    key={e.id}
                    type="button"
                    className={`ts-block ${e.status}${e.billable ? '' : ' nb'}${e.id === selectedId ? ' sel' : ''}`}
                    style={{ top: b.top, height: b.height }}
                    title={`${e.matters?.number ?? ''} ${e.narration} (${formatMinutes(e.minutes)}, ${e.status})`}
                    onClick={() => onOpenEntry(e)}
                  >
                    <span className="ts-bt">{e.matters?.number} {formatMinutes(e.minutes)}</span>
                    <span className="ts-bn">{e.narration}</span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
