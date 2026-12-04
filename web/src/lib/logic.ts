// Pure logic: no I/O, no React.

/** "1:30", "90", "1.5h", "1h30m", "45m" -> minutes; null if not understood. */
export function parseMinutes(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, '')
  if (!s) return null
  let m: RegExpMatchArray | null
  let mins: number
  if ((m = s.match(/^(\d+):([0-5]?\d)$/))) mins = Number(m[1]) * 60 + Number(m[2])
  else if ((m = s.match(/^(\d+)$/))) mins = Number(m[1])
  else if ((m = s.match(/^(\d*\.?\d+)(?:h|hr|hrs|hours?)$/))) mins = Math.round(Number(m[1]) * 60)
  else if ((m = s.match(/^(\d+)(?:m|min|mins|minutes?)$/))) mins = Number(m[1])
  else if ((m = s.match(/^(\d+)h(\d+)(?:m|min|mins)?$/))) mins = Number(m[1]) * 60 + Number(m[2])
  else return null
  return mins > 0 && mins <= 24 * 60 ? mins : null
}

/** Minutes as h:mm. */
export function formatMinutes(mins: number): string {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

/** Seconds -> minutes rounded UP to the next 6 minutes, minimum 6. */
export function roundUpToSix(seconds: number): number {
  const units = Math.ceil(Math.max(0, seconds) / 360)
  return Math.max(1, units) * 6
}

export interface TimerState {
  started_at: string | null
  elapsed_seconds: number
}

export function timerElapsedSeconds(t: TimerState, now: number = Date.now()): number {
  const running = t.started_at ? Math.max(0, Math.floor((now - Date.parse(t.started_at)) / 1000)) : 0
  return t.elapsed_seconds + running
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Graph /shares/{id}: base64url of the URL, prefixed with "u!", no padding. */
export function encodeShareUrl(url: string): string {
  const bytes = new TextEncoder().encode(url.trim())
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return 'u!' + btoa(bin).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
}

const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' })
export function formatMoney(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === '') return ''
  return aud.format(Number(n))
}

/** ISO date (YYYY-MM-DD, or a timestamp) -> DD/MM/YYYY. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  // A timestamp (Graph's UTC lastModifiedDateTime) is shown as its Brisbane date; a plain date as-is.
  if (/T\d{2}:/.test(iso)) {
    const d = new Date(iso)
    if (!isNaN(d.getTime())) return d.toLocaleDateString('en-AU', { timeZone: 'Australia/Brisbane', day: '2-digit', month: '2-digit', year: 'numeric' })
  }
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso
}

/** Parse a money input ("1,234.50", "$20") to a positive number rounded to cents; null if invalid. */
export function parseAmount(input: string): number | null {
  const s = input.replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const n = Math.round(Number(s) * 100) / 100
  return n > 0 ? n : null
}

export type TrustFormKind = 'receipt' | 'withdrawal' | 'transfer_to_office' | 'inter_matter_transfer'
export interface TrustLine {
  matter_id: string
  amount: number
}

/**
 * The user always enters a positive amount; the sign sent to the database depends on
 * the kind: receipts credit (+), withdrawals and transfers to office debit (-),
 * inter-matter transfers debit "from" and credit "to".
 */
export function buildTrustLines(
  kind: TrustFormKind,
  amount: number,
  matterId: string,
  toMatterId?: string,
): TrustLine[] {
  if (!(amount > 0)) throw new Error('Amount must be greater than zero')
  const cents = Math.round(amount * 100) / 100
  if (!matterId) throw new Error('Choose a matter')
  switch (kind) {
    case 'receipt':
      return [{ matter_id: matterId, amount: cents }]
    case 'withdrawal':
    case 'transfer_to_office':
      return [{ matter_id: matterId, amount: -cents }]
    case 'inter_matter_transfer':
      if (!toMatterId) throw new Error('Choose the matter to transfer to')
      if (toMatterId === matterId) throw new Error('Choose two different matters')
      return [
        { matter_id: matterId, amount: -cents },
        { matter_id: toMatterId, amount: cents },
      ]
  }
}

/** Local-date helpers (YYYY-MM-DD) for the week view. */
export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export function parseIsoDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export function addDays(iso: string, n: number): string {
  const d = parseIsoDate(iso)
  d.setDate(d.getDate() + n)
  return toIsoDate(d)
}
/** Monday of the week containing the date. */
export function weekStart(iso: string): string {
  const d = parseIsoDate(iso)
  return addDays(iso, -((d.getDay() + 6) % 7))
}

/** Pick the cached MSAL account matching the user's email (case-insensitive). */
export function findAccountByEmail<T extends { username: string }>(accounts: T[], email: string): T | undefined {
  const e = email.trim().toLowerCase()
  return accounts.find((a) => a.username.toLowerCase() === e)
}

/** Matter folders: one SharePoint library, folders named as MatterX named them
 * ("<client> - <matter title> - <matter number>"). A matter's own sharepoint_url wins. */
export const MATTERS_LIBRARY: string =
  import.meta.env.VITE_MATTERS_LIBRARY || 'https://contoso.sharepoint.com/sites/Matters/Matters/'

/** SharePoint and Windows refuse these in a folder name; MatterX dropped them. */
const clean = (s: string) => s.replace(/["*:<>?/\\|#%]/g, '').replace(/\s+/g, ' ').trim()

export function matterFolderUrl(m: { number: string; title: string; sharepoint_url?: string | null; clients?: { name?: string } | null }): string {
  if (m.sharepoint_url) return m.sharepoint_url
  const name = [m.clients?.name ?? '', m.title, m.number].map(clean).filter(Boolean).join(' - ')
  return MATTERS_LIBRARY + encodeURIComponent(name)
}
