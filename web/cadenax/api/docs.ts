/* eslint-disable @typescript-eslint/no-explicit-any */
// SharePoint through Microsoft Graph (src/lib/graph.ts, MSAL, Sites.Selected): a matter's recent files, file search
// across the matter libraries this app is granted, and precedents search. Graph needs a Microsoft sign-in of its own:
// without one a route answers 428 "connect", and CadenaX shows its Connect button; Connect opens the Microsoft popup
// from that click (sp/connect-url), then the page reloads.
import { connectGraph, graphGet, GraphAuthError, resolveFolderUrl, type DriveItem } from '../../src/lib/graph'
import { fail, notHere, type Ctx, type Router } from './core'
import { matterFolderUrl } from './shapes'
import { allMatters, localKey, matterByNumber, readLocal, whoami, writeLocal } from './session'

async function graph<T>(f: () => Promise<T>): Promise<T> {
  try { return await f() } catch (e) {
    if (e instanceof GraphAuthError) return fail(428, 'connect')
    throw e
  }
}

async function connectUrl() {
  await whoami()
  try { await connectGraph() } catch (e) { fail(400, `Microsoft sign-in did not finish: ${e instanceof Error ? e.message : e}`) }
  return { url: location.href }
}

const fileRow = (it: any, path: string) => ({
  name: it.name, path, webUrl: it.webUrl, size: it.size ?? 0, modified: it.lastModifiedDateTime ?? '',
  modifiedBy: it.lastModifiedBy?.user?.displayName ?? null, created: it.createdDateTime ?? '', createdBy: it.createdBy?.user?.displayName ?? null,
})

/** The matter's SharePoint folder, newest 150 files, five folders deep, 2000 items at most. */
async function spMatter(c: Ctx) {
  await whoami()
  const m: any = await matterByNumber(c.q('number'))
  if (!m.sharepoint_drive_id || !m.sharepoint_item_id) fail(404, `Matter ${m.number} has no SharePoint folder yet.`)
  return graph(async () => {
    const files: any[] = []
    let seen = 0, truncated = false
    const walk = async (itemId: string, prefix: string, depth: number) => {
      let next: string | undefined = `/drives/${m.sharepoint_drive_id}/items/${itemId}/children?$top=200&$select=id,name,webUrl,size,lastModifiedDateTime,lastModifiedBy,createdDateTime,createdBy,folder,file`
      while (next) {
        const page: any = await graphGet(next)
        for (const it of page.value as any[]) {
          if (++seen > 2000) { truncated = true; return }
          const path = prefix ? `${prefix}/${it.name}` : it.name
          if (it.folder) { if (depth < 5) await walk(it.id, path, depth + 1) } else files.push(fileRow(it, path))
        }
        next = page['@odata.nextLink']
      }
    }
    await walk(m.sharepoint_item_id, '', 1)
    files.sort((a, b) => (a.modified < b.modified ? 1 : -1))
    return { number: m.number, webUrl: matterFolderUrl(m), files: files.slice(0, 150), truncated }
  })
}

const TYPES: Record<string, string[]> = { word: ['docx', 'doc'], pdf: ['pdf'], excel: ['xlsx', 'xls', 'xlsm', 'csv'], powerpoint: ['pptx', 'ppt'], email: ['msg', 'eml'] }

/** Search one drive (or one folder in it); Graph's drive search is what Sites.Selected allows. */
async function searchIn(driveId: string, itemId: string | null, q: string): Promise<any[]> {
  const base = itemId ? `/drives/${driveId}/items/${itemId}` : `/drives/${driveId}/root`
  const out: any[] = []
  let next: string | undefined = `${base}/search(q='${encodeURIComponent(q.replace(/'/g, "''"))}')?$top=200`
  while (next && out.length < 1000) {
    const page: any = await graphGet(next)
    out.push(...page.value)
    next = page['@odata.nextLink']
  }
  return out.filter((x) => x.file)
}

async function runSearch(c: Ctx, scope: { driveId: string; itemId: string | null }[]) {
  const q = c.q('q').trim()
  if (!q) fail(400, 'Refused: Type something to search for.')
  const type = TYPES[c.q('type')] ?? null
  const since = Number(c.q('since')) || 0
  const size = Math.min(50, Math.max(5, Number(c.q('size')) || 25)), from = Math.max(0, Number(c.q('from')) || 0)
  const matters = await allMatters()
  return graph(async () => {
    const found = (await Promise.all(scope.map((s) => searchIn(s.driveId, s.itemId, q)))).flat()
    const cutoff = since ? Date.now() - since * 86_400_000 : 0
    const hits = found
      .filter((it) => !type || type.includes(String(it.name).split('.').pop()?.toLowerCase() ?? ''))
      .filter((it) => !cutoff || Date.parse(it.lastModifiedDateTime) >= cutoff)
      .map((it) => {
        const m = matters.find((x) => x.sharepoint_url && it.webUrl?.toLowerCase().startsWith(String(x.sharepoint_url).toLowerCase()))
        return {
          name: it.name, webUrl: it.webUrl, modified: it.lastModifiedDateTime ?? '', by: it.lastModifiedBy?.user?.displayName ?? null, size: it.size ?? 0,
          summary: '', localPath: null, localFull: null, matterNumber: m?.number ?? null,
          folderUrl: it.webUrl ? String(it.webUrl).replace(/\/[^/]*$/, '') : null, client: m?.clients?.name ?? null, matterDesc: m?.title ?? null,
        }
      })
    const sort = c.q('sort')
    if (sort === 'newest') hits.sort((a, b) => (a.modified < b.modified ? 1 : -1))
    else if (sort === 'oldest') hits.sort((a, b) => (a.modified > b.modified ? 1 : -1))
    else if (sort === 'name') hits.sort((a, b) => a.name.localeCompare(b.name))
    const page = hits.slice(from, from + size)
    return { total: hits.length, more: from + size < hits.length, from, hits: page, pageSorted: true, next: from + page.length }
  })
}

/** Search a matter's folder, or every matter library this app can reach. */
async function search(c: Ctx) {
  await whoami()
  if (c.q('matter')) {
    const m: any = await matterByNumber(c.q('matter'))
    if (!m.sharepoint_drive_id) fail(404, `Matter ${m.number} has no SharePoint folder yet.`)
    return runSearch(c, [{ driveId: m.sharepoint_drive_id, itemId: m.sharepoint_item_id }])
  }
  const drives = [...new Set((await allMatters()).map((m: any) => m.sharepoint_drive_id).filter(Boolean))] as string[]
  if (!drives.length) fail(404, 'No matter has a SharePoint folder yet, so there is nowhere to search.')
  return runSearch(c, drives.map((d) => ({ driveId: d, itemId: null })))
}

// ---------------------------------------------------------------- precedents: a SharePoint folder chosen in Settings (kept in this browser)
async function precedents() {
  const p = readLocal<{ web: string; name: string } | null>(await localKey('precedents'), null)
  return { web: p?.web ?? '', name: p?.name ?? '', default: !p, rel: null }
}
async function precedentsSet(c: Ctx) {
  const url = String(c.body?.url ?? '').trim()
  const key = await localKey('precedents')
  if (!url) { writeLocal(key, null); return precedents() }
  if (!/^https:\/\/[^/]+\.sharepoint\.com\//i.test(url)) fail(400, "Refused: That isn't a SharePoint link. Open the folder in SharePoint and copy its address.")
  const item: DriveItem = await graph(() => resolveFolderUrl(url))
  if (!item.folder) fail(400, 'Refused: That link is to a file. Paste the link to the folder.')
  writeLocal(key, { web: item.webUrl, name: item.name, driveId: item.parentReference?.driveId, itemId: item.id })
  return precedents()
}
async function precedentsSearch(c: Ctx) {
  const p = readLocal<{ driveId?: string; itemId?: string } | null>(await localKey('precedents'), null)
  if (!p?.driveId || !p.itemId) fail(404, 'Choose the precedents folder first (Settings > Precedents).')
  return runSearch(c, [{ driveId: p!.driveId!, itemId: p!.itemId! }])
}

export function docRoutes(r: Router): void {
  r.on('GET', 'sp/connect-url', connectUrl)
    .on('GET', 'sp/matter', spMatter)
    .on('GET', 'search', search)
    .on('GET', 'precedents', precedents)
    .on('POST', 'precedents', precedentsSet)
    .on('GET', 'precedents/search', precedentsSearch)
    // Needs more than Sites.Selected (the user's recent files across Microsoft 365) or the local OneDrive folder.
    .on('GET', 'sp/recent', () => notHere('GET sp/recent'))
    .on('GET', 'library', () => notHere('GET library'))
    .on('GET', 'library/matter', () => notHere('GET library/matter'))
    .on('GET', 'finance/realisation', () => notHere('GET finance/realisation'))
}
