// Matter folders in SharePoint Online. CadenaX opened the OneDrive-synced copy on the computer ("Local folder");
// the web version opens the folder in SharePoint instead. Folders sit in one hard-coded library, named as
// MatterX named them: "<client> - <matter title> - <matter number>". A matter's own sharepoint_url wins.
import { fail, type Ctx, type Router } from './core'
import { matterByNumber } from './session'
import { MATTERS_LIBRARY, matterFolderUrl } from './shapes'

/** Open a URL in a new tab, inside the click that asked for it. */
export function openTab(url: string): void {
  const w = window.open(url, '_blank')
  if (!w) fail(400, `The browser blocked the new tab. Allow pop-ups for ${location.host}, or open ${url}`)
  else w.opener = null
}

async function openMatterFolder(c: Ctx) {
  const n = String(c.body?.number ?? '').trim()
  if (!n) fail(400, 'Choose a matter first.')
  const m = await matterByNumber(n)
  if (!m) fail(404, `No matter ${n}.`)
  openTab(matterFolderUrl(m))
  return { ok: true }
}

export function folderRoutes(r: Router): void {
  r.on('POST', 'folders/open', openMatterFolder)
    .on('POST', 'folders/web', openMatterFolder)
    .on('POST', 'folders/library-web', () => { openTab(MATTERS_LIBRARY); return { ok: true } })
}
