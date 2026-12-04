import { describe, expect, it } from 'vitest'
import page from '../../index.html?raw'
import { ApiError, Router, toApiError } from './core'
import { buildRouter } from './index'

describe('Router', () => {
  it('matches method, literal segments and :params, decoding params', async () => {
    const r = new Router()
      .on('POST', 'time/move', () => 'move')
      .on('POST', 'time/:id/post', (c) => `post ${c.params.id}`)
      .on('DELETE', 'favourites/:n', (c) => `fav ${c.params.n}`)
      .on('GET', 'week', (c) => `${c.q('from')}..${c.q('to')}`)
    expect(await r.handle('POST', 'time/move', {})).toBe('move')
    expect(await r.handle('post', 'time/abc/post')).toBe('post abc')
    expect(await r.handle('DELETE', 'favourites/TEST%20001')).toBe('fav TEST 001')
    expect(await r.handle('GET', 'week?from=2026-12-01&to=2026-12-05')).toBe('2026-12-01..2026-12-05')
  })

  it('answers an unknown route with 501 and a plain message', async () => {
    const r = new Router()
    await expect(r.handle('GET', 'nope/x?y=1')).rejects.toMatchObject({ status: 501, message: 'Not available in the web version yet: GET nope/x' })
  })

  it('turns database errors into statuses', () => {
    expect(toApiError({ code: '42501', message: 'new row violates row-level security policy' }).status).toBe(403)
    expect(toApiError({ code: 'PGRST301', message: 'JWT expired' }).status).toBe(401)
    expect(toApiError(new Error('Only draft time can be deleted')).status).toBe(400)
    expect(toApiError(new ApiError(409, 'x')).status).toBe(409)
  })
})

describe('route table', () => {
  const r = buildRouter()
  // Every literal route CadenaX's page calls, as api("METHOD", "path...") / request("METHOD", "path...").
  const calls = new Set<string>()
  for (const m of page.matchAll(/(?:api|apiRaw|request)\("([A-Z]+)",\s*([`"])([a-z][^`"]*)/g)) {
    const path = m[3].replace(/\$\{[^}]*\}/g, 'x').split('?')[0].replace(/[^a-z0-9/-].*$/i, '').replace(/\/$/, '/x')
    calls.add(`${m[1]} ${path}`)
  }
  const routed = (s: string) => { const [m, p] = s.split(' '); return r.match(m, p) }

  it('finds the page calls', () => {
    expect(calls.size).toBeGreaterThan(60)
    expect(calls.has('GET me')).toBe(true)
  })

  it('has a route (answer or deliberate 501) for every call the page makes', () => {
    const missing = [...calls].filter((c) => !routed(c))
    expect(missing).toEqual([])
  })

  it('answers the timesheet routes from the database (not 501)', async () => {
    for (const s of ['GET me', 'GET worktypes', 'GET matters', 'GET favourites', 'GET week', 'POST time', 'PATCH time/x', 'DELETE time/x',
      'POST time/x/post', 'POST time/x/revert', 'POST time/move', 'GET time/others', 'POST timer/start', 'POST timer/stop', 'POST blocks',
      'DELETE blocks/x', 'GET setup', 'GET matter/time']) {
      expect(routed(s), s).not.toBeNull()
    }
  })
})
