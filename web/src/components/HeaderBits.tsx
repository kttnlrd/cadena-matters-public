import { useMemo, type ReactElement } from 'react'
import { THEME_LABEL, nextThemePref, setThemePref, useThemePref, type ThemePref } from '../lib/theme'

const ICON: Record<ThemePref, ReactElement> = {
  light: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4" /></>,
  dark: <path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z" />,
  system: <><rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></>,
}

/** One header button cycles Light, Dark, System (as CadenaX). */
export function ThemeToggle() {
  const pref = useThemePref()
  const next = nextThemePref(pref)
  const title = `Theme: ${THEME_LABEL[pref]}. Click for ${THEME_LABEL[next].replace(/ \(.*/, '')}`
  return (
    <button type="button" className="hic" title={title} aria-label={title} onClick={() => setThemePref(next)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{ICON[pref]}</svg>
    </button>
  )
}

type Pt = [number, number]

// Cadena Penrose triangle from 12 isometric cubes (geometry copied from CadenaX penrose(4, 1)).
function penrose(n: number, S: number) {
  const c30 = Math.cos(Math.PI / 6)
  const P = (x: number, y: number, z: number): Pt => [(x - y) * c30 * S, ((x + y) / 2 - z) * S]
  const cubes: number[][] = []
  for (let i = 0; i < n; i++) cubes.push([i, 0, 0])
  for (let j = 0; j < n; j++) cubes.push([n, j, 0])
  for (let k = 0; k < n; k++) cubes.push([n, n, k])
  const order = cubes.slice(1).concat([cubes[0]])
  const polys: { f: number; ci: number; p: Pt[] }[] = []
  order.forEach(([x, y, z]) => {
    const ci = cubes.findIndex((c) => c[0] === x && c[1] === y && c[2] === z)
    polys.push({ f: 0, ci, p: [P(x, y, z + 1), P(x + 1, y, z + 1), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)] })
    polys.push({ f: 1, ci, p: [P(x + 1, y, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x + 1, y, z + 1)] })
    polys.push({ f: 2, ci, p: [P(x, y + 1, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)] })
  })
  polys.push({ f: 0, ci: 0, p: [P(1, 0, 1), P(1, 1, 1), P(1, 0, 0)] })
  polys.forEach((o) => { o.p = o.p.map(([x, y]): Pt => [y, -x]) })
  const all = polys.flatMap((o) => o.p)
  const ys = all.map((p) => p[1]), xs = all.map((p) => p[0])
  const minY = Math.min(...ys), maxY = Math.max(...ys), minX = Math.min(...xs), maxX = Math.max(...xs)
  const apex = all.find((p) => Math.abs(p[1] - minY) < 1e-6)!
  const cx = apex[0], cy = minY + ((maxY - minY) * 2) / 3
  polys.forEach((o) => { o.p = o.p.map(([x, y]): Pt => [x - cx, y - cy]) })
  return { polys, x: minX - cx, y: minY - cy, w: maxX - minX, h: maxY - minY }
}

const GREENS = ['#28e09c', '#16695b', '#279e88']

export function PenroseMark() {
  const m = useMemo(() => penrose(4, 1), [])
  const pad = m.w * 0.03
  const vb = [m.x - pad, m.y - pad, m.w + 2 * pad, m.h + 2 * pad].map((v) => v.toFixed(3)).join(' ')
  return (
    <svg id="pmark" viewBox={vb} aria-hidden="true">
      {m.polys.map((o, i) => (
        <path
          key={i} fill={GREENS[o.f]} stroke={GREENS[o.f]} strokeWidth="0.03" strokeLinejoin="round"
          style={{ animationDelay: `${o.ci * 70}ms` }}
          d={'M' + o.p.map((q) => `${q[0].toFixed(3)} ${q[1].toFixed(3)}`).join(' L') + ' Z'}
        />
      ))}
    </svg>
  )
}
