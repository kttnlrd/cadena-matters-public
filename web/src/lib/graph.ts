import { acquireGraphToken, GraphConnectNeeded } from './msal'
import { supabase } from './client'

const BASE = 'https://graph.microsoft.com/v1.0'

export class GraphAuthError extends Error {
  constructor(message = 'Microsoft session expired') {
    super(message)
    this.name = 'GraphAuthError'
  }
}

export interface DriveItem {
  id: string
  name: string
  size?: number
  webUrl: string
  lastModifiedDateTime?: string
  folder?: { childCount: number }
  file?: { mimeType: string }
  parentReference?: { driveId: string; siteId?: string }
}

let userEmail: string | null = null
export function setGraphUser(email: string | null): void {
  userEmail = email
}

/** Run the Microsoft sign-in for Graph from a click (popup if needed). */
export async function connectGraph(): Promise<void> {
  await acquireGraphToken(await currentEmail(), { interactive: true })
}

/** The signed-in user's email: set by the app once staff loads, else read from the session. */
async function currentEmail(): Promise<string> {
  if (userEmail) return userEmail
  const { data } = await supabase.auth.getSession()
  const email = data.session?.user.email
  if (!email) throw new GraphAuthError('Not signed in')
  return email
}

async function send(path: string, init: RequestInit, forceRefresh: boolean): Promise<Response> {
  const email = await currentEmail()
  let token: string
  try {
    token = await acquireGraphToken(email, { forceRefresh })
  } catch (e) {
    if (e instanceof GraphConnectNeeded) throw new GraphAuthError(e.message)
    throw new GraphAuthError(`Microsoft sign-in failed: ${e instanceof Error ? e.message : e}`)
  }
  return fetch(path.startsWith('http') ? path : BASE + path, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
  })
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  let res = await send(path, init, false)
  if (res.status === 401) res = await send(path, init, true)
  if (res.status === 401) throw new GraphAuthError('Microsoft rejected the access token')
  if (!res.ok) {
    let msg = `Microsoft Graph error ${res.status}`
    try {
      msg = (await res.json()).error?.message ?? msg
    } catch {
      /* keep default */
    }
    throw new Error(msg)
  }
  return res
}

export async function listChildren(driveId: string, itemId: string): Promise<DriveItem[]> {
  const out: DriveItem[] = []
  let next: string | undefined = `/drives/${driveId}/items/${itemId}/children?$top=200`
  while (next) {
    const res: Response = await call(next)
    const json = await res.json()
    out.push(...json.value)
    next = json['@odata.nextLink']
  }
  return out.sort((a, b) => Number(!!b.folder) - Number(!!a.folder) || a.name.localeCompare(b.name))
}

export async function uploadSmallFile(driveId: string, parentId: string, file: File): Promise<DriveItem> {
  if (file.size > 4 * 1024 * 1024) throw new Error('Files over 4 MB are not supported yet')
  const res = await call(
    `/drives/${driveId}/items/${parentId}:/${encodeURIComponent(file.name)}:/content`,
    { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file },
  )
  return res.json()
}

/**
 * Folder for a SharePoint folder URL, found by site and library path rather than the /shares API
 * (which needs tenant-wide file access). Accepts the folder's address or a library view URL with ?id=.
 */
export async function resolveFolderUrl(url: string): Promise<DriveItem> {
  const u = new URL(url.trim())
  const path = (u.searchParams.get('id') ?? decodeURIComponent(u.pathname)).replace(/\/+$/, '')
  const parts = path.split('/').filter(Boolean)
  const managed = parts[0] === 'sites' || parts[0] === 'teams'
  const sitePath = managed ? parts.slice(0, 2).join('/') : ''
  const site = await (await call(`/sites/${u.hostname}${sitePath ? ':/' + sitePath : ''}?$select=id`)).json()
  const drives: { id: string; webUrl: string }[] = (await (await call(`/sites/${site.id}/drives?$select=id,webUrl`)).json()).value
  const full = `${u.origin}${path}`.toLowerCase()
  const drive = drives
    .map((d) => ({ ...d, base: decodeURIComponent(new URL(d.webUrl).pathname).replace(/\/+$/, '') }))
    .filter((d) => full === (u.origin + d.base).toLowerCase() || full.startsWith((u.origin + d.base).toLowerCase() + '/'))
    .sort((a, b) => b.base.length - a.base.length)[0]
  if (!drive) throw new Error('That link is not inside a document library this app can reach')
  const rel = path.slice(drive.base.length).replace(/^\/+/, '')
  const sel = '?$select=id,name,webUrl,parentReference,folder'
  const target = rel ? `/drives/${drive.id}/root:/${rel.split('/').map(encodeURIComponent).join('/')}${sel}` : `/drives/${drive.id}/root${sel}`
  const item: DriveItem = await (await call(target)).json()
  item.parentReference = { driveId: drive.id, siteId: site.id, ...(item.parentReference ?? {}) }
  return item
}

export async function getSiteIdForDrive(driveId: string): Promise<string | null> {
  try {
    const res = await call(`/drives/${driveId}/root?$select=sharepointIds`)
    return (await res.json()).sharepointIds?.siteId ?? null
  } catch {
    return null
  }
}

const OFFICE: Record<string, string> = {
  doc: 'ms-word', docx: 'ms-word', docm: 'ms-word', dot: 'ms-word', dotx: 'ms-word',
  xls: 'ms-excel', xlsx: 'ms-excel', xlsm: 'ms-excel',
  ppt: 'ms-powerpoint', pptx: 'ms-powerpoint',
}

/** Desktop-app link for Office files; plain webUrl for everything else. */
export function openLink(item: DriveItem): { href: string; newTab: boolean } {
  const ext = item.name.split('.').pop()?.toLowerCase() ?? ''
  const scheme = OFFICE[ext]
  return scheme ? { href: `${scheme}:ofe|u|${item.webUrl}`, newTab: false } : { href: item.webUrl, newTab: true }
}

/** GET a Graph path (or full URL) as JSON. */
export async function graphGet<T = unknown>(path: string): Promise<T> {
  return (await call(path)).json() as Promise<T>
}
