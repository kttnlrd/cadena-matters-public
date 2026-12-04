// Theme: localStorage "theme" holds "light" | "dark" | "system" (anything else means system). The resolved theme is
// written to <html data-theme>; index.html does the same before first paint. Each theme declares its own
// color-scheme (only light / only dark) in styles.css so Chrome's force-dark never inverts it.
import { useSyncExternalStore } from 'react'

export type ThemePref = 'light' | 'dark' | 'system'
export const THEME_LABEL: Record<ThemePref, string> = { light: 'Light', dark: 'Dark', system: 'System (follows your device)' }
const NEXT: Record<ThemePref, ThemePref> = { light: 'dark', dark: 'system', system: 'light' }

const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null
const subs = new Set<() => void>()

export function getThemePref(): ThemePref {
  try {
    // CadenaX's page (served at "/") stores it as JSON ("\"dark\""); read either form, write JSON.
    const t = (localStorage.getItem('theme') ?? '').replace(/"/g, '')
    return t === 'light' || t === 'dark' ? t : 'system'
  } catch { return 'system' }
}

function resolve(pref: ThemePref): 'light' | 'dark' {
  return pref === 'system' ? (mq?.matches ? 'light' : 'dark') : pref
}

export function applyTheme(): void {
  const t = resolve(getThemePref())
  document.documentElement.setAttribute('data-theme', t)
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', `only ${t}`)
  subs.forEach((f) => f())
}

export function setThemePref(pref: ThemePref): void {
  try { localStorage.setItem('theme', JSON.stringify(pref)) } catch { /* private mode: applies for this session only */ }
  applyTheme()
}

export const nextThemePref = (p: ThemePref): ThemePref => NEXT[p]

mq?.addEventListener('change', applyTheme) // the OS switched light/dark (matters when System)
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === 'theme' || e.key === null) applyTheme() })

export function useThemePref(): ThemePref {
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => { subs.delete(f) } },
    getThemePref,
    () => 'system' as ThemePref,
  )
}
