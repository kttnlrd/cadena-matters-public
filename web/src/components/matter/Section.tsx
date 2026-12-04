import { useState, type ReactNode } from 'react'
import './matter.css'

const KEY = 'cm.matterSections'

function readSaved(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
}

/** Open/closed state of the matter page's sections; remembered only when changed by hand (as CadenaX). */
export function useSections(defaults: Record<string, boolean>) {
  const [saved, setSaved] = useState(readSaved)
  const isOpen = (id: string) => (id in saved ? saved[id] : (defaults[id] ?? true))
  const setOpen = (id: string, open: boolean) => {
    if (isOpen(id) === open) return
    const next = { ...saved, [id]: open }
    setSaved(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      /* storage full or blocked: the state just isn't remembered */
    }
  }
  /** Open a section and scroll to it (section nav, the header's Bill link). */
  const goTo = (id: string) => {
    setOpen(id, true)
    requestAnimationFrame(() => document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  return { isOpen, setOpen, goTo }
}

/** A folding section; its body mounts only while open, so closed sections load nothing. */
export function Section({
  id, title, sub, open, onOpen, actions, children,
}: {
  id: string
  title: string
  sub?: ReactNode
  open: boolean
  onOpen: (open: boolean) => void
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section id={`sec-${id}`} className="panel m-sec">
      <div className="m-sec-head">
        <button type="button" className="m-sec-toggle" aria-expanded={open} onClick={() => onOpen(!open)}>
          <span className="m-caret">{open ? '▾' : '▸'}</span>
          <h2>{title}</h2>
          {sub && <span className="muted m-sec-sub">{sub}</span>}
        </button>
        {open && actions}
      </div>
      {open && <div className="m-sec-body">{children}</div>}
    </section>
  )
}

export function SectionNav({ items, onGo }: { items: { id: string; label: string }[]; onGo: (id: string) => void }) {
  return (
    <nav className="m-nav" aria-label="Matter sections">
      {items.map((i) => (
        <button key={i.id} type="button" className="link" onClick={() => onGo(i.id)}>{i.label}</button>
      ))}
    </nav>
  )
}
