// CadenaX's request(method, path, body) answered from our Supabase database instead of CadenaX's Rust server.
// shared.js (patched, see ../PATCHES.md) waits for window.cxApiReady / window.cxApi and hands every call here.
import { Router, notHere, type Ctx } from './core'
import { loginUrl, signout } from './session'
import { timeRoutes } from './time'
import { billingRoutes } from './billing'
import { financeRoutes } from './finance'
import { docRoutes } from './docs'
import { folderRoutes } from './folders'

export function buildRouter(): Router {
  const r = new Router()
  r.on('GET', 'login-url', loginUrl)
    .on('POST', 'signout', signout)
  timeRoutes(r)
  billingRoutes(r)
  financeRoutes(r)
  docRoutes(r)
  folderRoutes(r)
  desktopRoutes(r)
  return r
}

/** Routes for the desktop app's own machinery: answered as "nothing here" where CadenaX copes, 501 otherwise. */
function desktopRoutes(r: Router): void {
  // No activity tracker in a browser: the same answer CadenaX gives when no tracker runs.
  r.on('GET', 'activity', (c: Ctx) => ({ date: c.q('date'), tracking: null, activeSecs: 0, spans: [], suggestions: [], totals: [], slices: [] }))
  for (const [m, p] of [
    ['POST', 'tracking'], ['GET', 'update'], ['POST', 'update/check'], ['POST', 'update/install'],
    ['GET', 'folders'], ['POST', 'folders'], ['POST', 'folders/browse'],
    ['POST', 'folders/sync'], ['GET', 'find-folder'],
    ['GET', 'claude'], ['POST', 'claude'], ['GET', 'claude/home'], ['POST', 'claude/home'], ['POST', 'claude/open'],
    ['GET', 'calendar'], ['GET', 'calendar/connect-url'],
    ['GET', 'diagrams'], ['GET', 'diagrams/file'], ['POST', 'diagrams'], ['POST', 'diagrams/export'],
    ['GET', 'policies'], ['POST', 'policies/folder'], ['GET', 'policies/doc'], ['GET', 'policies/history'], ['GET', 'policies/edit-url'],
    ['GET', 'policies/can-edit'], ['POST', 'policies/delete'], ['POST', 'policies/restore'],
    ['GET', 'perms/admin'], ['POST', 'perms/admin'], ['POST', 'team/folder'],
    ['POST', 'library/open'], ['POST', 'library/version-plan'], ['POST', 'library/version-save'],
    ['POST', 'billing/rewrite'], ['POST', 'billing/narrative'],
  ] as const) r.on(m, p, () => notHere(`${m} ${p}`))
}

declare global {
  interface Window {
    cxApi?: Promise<(m: string, p: string, b?: unknown) => Promise<unknown>>
    cxApiReady?: (h: (m: string, p: string, b?: unknown) => Promise<unknown>) => void
  }
}

const router = buildRouter()
const handler = (m: string, p: string, b?: unknown) => router.handle(m, p, b)
if (typeof window !== 'undefined') {
  if (window.cxApiReady) window.cxApiReady(handler)
  else window.cxApi = Promise.resolve(handler)
}

if (typeof document !== 'undefined') {
  void import('./wording').then(({ startWording }) => {
    if (document.body) startWording()
    else document.addEventListener('DOMContentLoaded', () => startWording(), { once: true })
  })
}
