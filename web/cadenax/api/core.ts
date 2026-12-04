// The route table: "METHOD path?query" from CadenaX's request() to a handler that answers in CadenaX's JSON shape.
// Errors carry an HTTP-like status as CadenaX's server sends them (401 shows CadenaX's sign-in, 403 a one-line note).

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'ApiError'
  }
}

export const fail = (status: number, message: string): never => {
  throw new ApiError(status, message)
}

/** A route this web version does not answer. */
export const notHere = (route: string): never => fail(501, `Not available in the web version yet: ${route}`)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = any

export interface Ctx {
  method: string
  path: string
  params: Record<string, string>
  query: URLSearchParams
  body: Body
  q: (k: string) => string
}

export type Handler = (c: Ctx) => Promise<unknown> | unknown

export interface Route {
  method: string
  pattern: string
  handler: Handler
}

export class Router {
  routes: Route[] = []
  on(method: string, pattern: string, handler: Handler): this {
    this.routes.push({ method, pattern, handler })
    return this
  }

  /** The route and its :params for a request, or null. */
  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    const parts = path.replace(/^\/+|\/+$/g, '').split('/')
    for (const route of this.routes) {
      if (route.method !== '*' && route.method !== method) continue
      const pat = route.pattern.split('/')
      if (pat.length !== parts.length) continue
      const params: Record<string, string> = {}
      let ok = true
      for (let i = 0; i < pat.length; i++) {
        if (pat[i].startsWith(':')) {
          let v = parts[i]
          try { v = decodeURIComponent(v) } catch { /* keep as sent */ }
          params[pat[i].slice(1)] = v
        } else if (pat[i] !== parts[i]) { ok = false; break }
      }
      if (ok) return { route, params }
    }
    return null
  }

  async handle(method: string, fullPath: string, body?: Body): Promise<unknown> {
    const m = method.toUpperCase()
    const [path, qs = ''] = fullPath.split('?', 2)
    const found = this.match(m, path)
    if (!found) return notHere(`${m} ${path}`)
    const query = new URLSearchParams(qs)
    const ctx: Ctx = { method: m, path, params: found.params, query, body: body ?? {}, q: (k) => query.get(k) ?? '' }
    try {
      return await found.route.handler(ctx)
    } catch (e) {
      throw toApiError(e)
    }
  }
}

/** Database and other errors as CadenaX shows them: the message, with a status. */
export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e
  const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  const code = typeof e === 'object' && e && 'code' in e ? String((e as { code: unknown }).code) : ''
  // PostgREST: 42501 is a permission refusal (RLS or a function's own check); PGRST301 an expired token.
  if (code === 'PGRST301' || /JWT expired/i.test(msg)) return new ApiError(401, 'Please sign in.')
  if (code === '42501' || /permission/i.test(msg)) return new ApiError(403, msg)
  return new ApiError(400, msg)
}

// ---------------------------------------------------------------- small shared helpers
/** Supabase's { data, error } as data, throwing the error. */
export function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw toApiError(r.error)
  return r.data as T
}

export const num = (v: unknown): number => (v === null || v === undefined || v === '' ? 0 : Number(v))
export const hours = (minutes: unknown): number => Math.round(num(minutes) / 60 * 100) / 100
export const round2 = (v: number): number => Math.round(v * 100) / 100
