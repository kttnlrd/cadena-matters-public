import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'

export type MenuItem = { label: string; to: string }
export type MenuGroup = { label: string; base: string; items: MenuItem[]; icon?: string; title?: string }

/** Top menu: each group opens on click; Escape or a click elsewhere closes it. */
export default function NavMenu({ groups }: { groups: MenuGroup[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const ref = useRef<HTMLElement>(null)
  const loc = useLocation()

  useEffect(() => setOpen(null), [loc.pathname, loc.search, loc.hash])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(null) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  // Links like /trust#reconciliation: scroll to the anchor once the page has rendered.
  useEffect(() => {
    if (!loc.hash) return
    const t = setTimeout(() => document.getElementById(loc.hash.slice(1))?.scrollIntoView({ behavior: 'smooth' }), 300)
    return () => clearTimeout(t)
  }, [loc.pathname, loc.hash])

  const here = loc.pathname + loc.search + loc.hash
  const group = (g: MenuGroup) => {
    const active = loc.pathname === g.base || loc.pathname.startsWith(g.base + '/')
    return (
      <div key={g.label} className="menu">
        <button
          type="button" className={`menu-btn${active ? ' active' : ''}${g.icon ? ' icon' : ''}`}
          aria-haspopup="menu" aria-expanded={open === g.label} title={g.title}
          onClick={() => setOpen(open === g.label ? null : g.label)}
        >
          {g.icon ?? g.label}<span className="caret" aria-hidden />
        </button>
        {open === g.label && (
          <div className="menu-list" role="menu">
            {g.items.map((i) => (
              <Link key={i.to} to={i.to} role="menuitem" className={here === i.to ? 'current' : ''}>{i.label}</Link>
            ))}
          </div>
        )}
      </div>
    )
  }
  return (
    <nav ref={ref} className="topmenu">
      {groups.map(group)}
    </nav>
  )
}
