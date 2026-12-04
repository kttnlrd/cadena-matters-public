# CadenaX front end in Cadena Matters

CadenaX's own page runs at `/`, unchanged except for the edits below. Its server calls are answered from our
Supabase database by `web/cadenax/api/` instead of CadenaX's Rust server. The React app is at `/m/`.

Source: the private CadenaX-src repo, `src/` at commit 472c9fa.

## The copies

| Ours | CadenaX | State |
|---|---|---|
| `web/index.html` | `src/app.html` | 2 lines added (below) |
| `web/cadenax/public/assets/shared.js` | `src/shared.js` | 1 line added (below) |
| `web/cadenax/public/assets/shared.css` | `src/shared.css` | unchanged |
| `web/cadenax/public/assets/cadena-logo.png`, `lawkitty-cat.png` | `src/assets/` | unchanged |

`web/cadenax/public` is Vite's public folder, so these are served as they are at `/assets/...`, where app.html
expects them. Check a new CadenaX version with `diff`:

    diff CadenaX-src/src/app.html cm/web/index.html
    diff CadenaX-src/src/shared.js cm/web/cadenax/public/assets/shared.js

To take a new version, copy the files over and apply the three edits again.

## Edits

1. **shared.js, `request()`: first line added.** Every server call goes through `request(method, path, body)`.
   The added line hands the call to the adapter and returns its answer; the original `fetch("/api/...")` lines
   below it no longer run (left in place to keep the diff to one line). The adapter is an ES module, which
   loads after app.html's inline script has started, so `request()` waits on a promise
   (`window.cxApi`, resolved through `window.cxApiReady`) until it is there.

2. **app.html, `<head>`: one line added after the shared.js script.** Loads
   `/assets/cadena-matters.css` (our additions) and the adapter module `/cadenax/api/index.ts` (Vite bundles it).

3. **app.html, header: one line added after `<nav id="nav"></nav>`.** `<span id="cm-links">` with links to the
   React pages: Trust (`/m/trust`), Clients (`/m/matters`), Invoices (`/m/billing?tab=invoices`),
   Finance (`/m/finance`), Setup (`/m/setup/staff`).

Nothing else in the CadenaX files is changed. Styling for the links and the hidden controls is in
`web/cadenax/public/assets/cadena-matters.css`, which is ours.

## Hidden with CSS (cadena-matters.css)

Desktop-only controls: the floating timer widget button, activity tracking, pop-out windows, the updater.
Menu entries whose pages need the desktop or aren't ported: Timesheet > Activity and Suggested time entries
(the activity tracker), Matters > Matter list (the local OneDrive folder), Tools > Structure diagrams and
Policies (separate pages, `/structures` and `/policies`, not copied yet).

## CadenaX's own dialogs

app.html and shared.js use no `window.confirm`, `prompt` or `alert`. The adapter adds none. The one browser
action the adapter takes is `window.open` for "Preview PDF" on a draft (it opens our invoice page,
`/m/billing/invoices/<id>`, in a new tab, inside the click that asked for it).

## Wording swapped as the page renders (api/wording.ts)

The CadenaX files still say "MatterX" and "Local folder". `api/wording.ts` swaps them in the rendered page (text
nodes and the title, placeholder and aria-label attributes; never form values): "MatterX" becomes "Cadena Matters"
and "Local folder" becomes "SharePoint". Add a pair to `SWAPS` to change more wording without touching app.html.

## Matter folders

"Local folder" opened the OneDrive-synced copy on the computer. Here `folders/open`, `folders/web` and
`folders/library-web` open SharePoint Online in a new tab. The folder is the matter's `sharepoint_url` if set,
otherwise the hard-coded Matters library (`MATTERS_LIBRARY` in `src/lib/logic.ts`,
set by `VITE_MATTERS_LIBRARY`) plus "<client> - <matter title> - <number>",
MatterX's naming. The timesheet side panel's duplicate button is hidden in cadena-matters.css.

## Settings that CadenaX kept on the computer

Favourites, calendar blocks, the timer's work type, the billing switches and the precedents folder are saved
per person in the `user_prefs` table (migration 0014), not in the browser. Values an earlier build left in
localStorage are moved across the first time they are read.
