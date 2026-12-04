import { useState, type FormEvent } from 'react'
import { updateMatter, type Matter } from '../lib/db'
import {
  connectGraph, getSiteIdForDrive, listChildren, openLink, resolveFolderUrl, uploadSmallFile, type DriveItem,
} from '../lib/graph'
import { formatDate } from '../lib/logic'
import { ErrorBox, errText, useLoad } from './common'

export default function DocumentsTab({ matter: m, onLinked }: { matter: Matter; onLinked: () => void }) {
  if (!m.sharepoint_drive_id || !m.sharepoint_item_id) return <LinkForm matter={m} onLinked={onLinked} />
  return <Browser driveId={m.sharepoint_drive_id} rootId={m.sharepoint_item_id} rootName="Matter folder" url={m.sharepoint_url} />
}

function useGraphError() {
  const [error, setError] = useState<{ msg: string } | null>(null)
  return {
    error,
    set: (e: unknown) => setError({ msg: errText(e) }),
    clear: () => setError(null),
  }
}

function Browser({ driveId, rootId, rootName, url }: { driveId: string; rootId: string; rootName: string; url: string | null }) {
  const [path, setPath] = useState<{ id: string; name: string }[]>([{ id: rootId, name: rootName }])
  const current = path[path.length - 1]
  const items = useLoad<DriveItem[]>(() => listChildren(driveId, current.id), [driveId, current.id])
  const up = useGraphError()
  const [busy, setBusy] = useState(false)

  async function upload(file: File | undefined) {
    if (!file) return
    setBusy(true)
    up.clear()
    try {
      await uploadSmallFile(driveId, current.id, file)
      await items.reload()
    } catch (e) {
      up.set(e)
    } finally {
      setBusy(false)
    }
  }

  const listErr = items.error

  return (
    <div className="panel">
      <div className="row center" style={{ marginBottom: 8 }}>
        <div className="grow">
          {path.map((p, i) => (
            <span key={p.id}>
              {i > 0 && ' / '}
              {i < path.length - 1 ? (
                <button className="link" onClick={() => setPath(path.slice(0, i + 1))}>{p.name}</button>
              ) : (
                <b>{p.name}</b>
              )}
            </span>
          ))}
        </div>
        {url && <a href={url} target="_blank" rel="noreferrer">Open in SharePoint</a>}
        <label className="inline">
          <input type="file" disabled={busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }} />
        </label>
      </div>
      <ErrorBox error={listErr} />
      {listErr && (
        <button type="button" onClick={() => { up.clear(); connectGraph().then(() => items.reload(), up.set) }}>
          Connect to SharePoint
        </button>
      )}
      {up.error && <ErrorBox error={up.error.msg} />}
      <table>
        <thead><tr><th>Name</th><th>Modified</th><th className="num">Size</th></tr></thead>
        <tbody>
          {(items.data ?? []).map((it) => (
            <tr key={it.id}>
              <td>
                {it.folder ? (
                  <button className="link" onClick={() => setPath([...path, { id: it.id, name: it.name }])}>
                    {it.name}/
                  </button>
                ) : (
                  <FileLink item={it} />
                )}
              </td>
              <td>{formatDate(it.lastModifiedDateTime)}</td>
              <td className="num">{it.size !== undefined && !it.folder ? `${Math.max(1, Math.round(it.size / 1024))} KB` : ''}</td>
            </tr>
          ))}
          {!items.loading && !listErr && !(items.data ?? []).length && (
            <tr><td colSpan={3} className="muted">This folder is empty.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

function FileLink({ item }: { item: DriveItem }) {
  const l = openLink(item)
  return l.newTab ? (
    <a href={l.href} target="_blank" rel="noreferrer">{item.name}</a>
  ) : (
    <a href={l.href}>{item.name}</a>
  )
}

function LinkForm({ matter: m, onLinked }: { matter: Matter; onLinked: () => void }) {
  const [url, setUrl] = useState('')
  const g = useGraphError()
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    g.clear()
    setBusy(true)
    try {
      await connectGraph() // from the click, so a sign-in popup is allowed
      const item = await resolveFolderUrl(url)
      if (!item.folder) throw new Error('That link is not a folder')
      const driveId = item.parentReference?.driveId
      if (!driveId) throw new Error('Could not work out the document library for that folder')
      const siteId = item.parentReference?.siteId ?? (await getSiteIdForDrive(driveId))
      await updateMatter(m.id, {
        sharepoint_site_id: siteId,
        sharepoint_drive_id: driveId,
        sharepoint_item_id: item.id,
        sharepoint_url: item.webUrl,
      })
      onLinked()
    } catch (err) {
      g.set(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2>Link SharePoint folder</h2>
      <p className="muted">Paste the URL of the matter's folder in SharePoint.</p>
      <div className="row">
        <label className="grow">
          Folder URL
          <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <button className="primary" disabled={busy}>Link folder</button>
      </div>
      {g.error && <ErrorBox error={g.error.msg} />}
    </form>
  )
}
