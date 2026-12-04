# CadenaX parity

Brief, 2026-12-04: "reflect the cadenax build into it. it should be cadenax plus whatever other
features as relevant like trust etc". Cadena Matters becomes CadenaX (screens, workflow, look) on
our own database, keeping what we have that CadenaX lacks (trust ledger, clients, invoices we issue
ourselves, finance from our own data).

CadenaX source: the private CadenaX-src repo. It is a Windows WebView2
app: UI in `src/app.html` (one file, ~6,200 lines, vanilla JS), shared styles `src/shared.css`,
Rust back end in `src/*.rs` talking to MatterX (Business Central) and Graph.

## Waves

Desktop-only features (activity tracker, always-on-top timer widget, Claude Code launcher, MCP
server, OneDrive local folder, pop-out windows, auto-update) wait for the Tauri phase.

### Wave A: daily screens (in progress)
- A1 Look and feel: CadenaX palette, fonts, header, panels, buttons, status pills, light/dark/system.
- A2 Matter view: CadenaX single-scroll matter view (tiles, time list with tick boxes and
  shift-click, Move to matter, Revert to draft, right-click menu, invoices, payments, trust ledger).
- A3 Timesheet: undo/redo (Ctrl+Z / Ctrl+Y), right-click menu (duplicate, delete, post), post the
  week's drafts, entry side panel like CadenaX.
- A4 Billing: worklist columns and filters as CadenaX, billing notes (matter tasks), "Why didn't
  this bill?" drawer, firm details for the invoice (ABN etc.).

### Wave B: finance and settings
- Table tools on every report: sort, group by, chart, copy to Excel, remembered layout.
- Billing target: firm and per earner, by month, typed-in figures, part years.
- Fixed fees in realisation (fee spread across the people whose time sits under it).
- Leave: per-person weekday grid (half days), built-in Qld public holidays plus extras.
- Estimates as fee arrangements (several per matter, budget versions), threshold toasts once per
  matter per threshold (75/90/100).
- Settings page (theme, defaults).

### Wave C: documents
- Matter search (drive search on granted sites; Sites.Selected, so no tenant-wide search API).
- Precedents (search scoped to the precedents folder, passage previews).
- Policies viewer (SharePoint Word files, reader, contents, version history, restore).
- Save next version (vN+1, [DRAFT]/[REVIEW]/[FINAL], (Tracked), _clean, 259-char path check).
- Structure diagrams (port `src/structures.html`), export to the matter folder.

### Wave D: assistants
- Suggested time entries from the Outlook calendar (needs Calendars.Read).
- Narrative rewrite with Claude (server-side function; no key in the browser).
- LawKitty link in the header.

### Tauri phase
Activity tracking and suggestions from it, timer widget, Claude launcher, MCP server, OneDrive
folder browser, pop-outs, start with Windows, auto-update.
