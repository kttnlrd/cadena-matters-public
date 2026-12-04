// Shared by the main window and the timer widget: small helpers and theme handling. Served at /assets/shared.js
// Loaded synchronously in <head> so the theme is set before first paint.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Pop-out windows (?popout=1) share the main window's localStorage. What a pop-out changes about its own page (which
// tab, which sub-view, which matter or document) is view state: VIEW_KEYS are kept in memory there and never reach the
// main window or the next start. Everything else (data and preferences such as dismissed suggestions, hidden matters,
// stats settings) is written to localStorage as in the main window, which re-reads it when another window writes.
// Reads fall back to localStorage, so a pop-out starts from the main window's settings.
const VIEW_KEYS = new Set(["tab", "statsSub", "statsEarner", "finSub", "mvMatter", "billMatter", "libPath", "settingsSection", "billFilter", "mvFilter", "mvCut", "mvSecs",
  "sdBy", "tgWho", "finBasis", "finWipView", "wizStep", "polLast", "polHome", "polOpen"]);
const POPOUT = new URLSearchParams(location.search).has("popout");
const popMem = {};
if (POPOUT) {
  const q = new URLSearchParams(location.search);
  for (const [param, key] of [["view", "tab"], ["sub", "statsSub"], ["fin", "finSub"], ["matter", "mvMatter"], ["bmatter", "billMatter"], ["path", "libPath"], ["earner", "statsEarner"]]) if (q.has(param)) popMem[key] = q.get(param);
}
const store = { get(k, d) { if (POPOUT && k in popMem) return popMem[k]; try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { if (POPOUT && VIEW_KEYS.has(k)) { popMem[k] = v; return; } try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const ipcSend = m => { try { window.ipc && window.ipc.postMessage(m); } catch (e) {} }; // not "ipc": the host defines window.ipc
const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// fetch("/api/...") as JSON; throws an Error carrying the HTTP status
async function request(method, path, body) {
  return (await (window.cxApi ||= new Promise(r => window.cxApiReady = r)))(method, path, body);  // Cadena Matters: answered from Supabase by /cadenax/api (PATCHES.md)
  const r = await fetch("/api/" + path, {method, headers: {"Content-Type": "application/json"}, body: body ? JSON.stringify(body) : undefined});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || r.statusText || "Bad response"); e.status = r.status; throw e; }
  return data;
}

// ---- theme: localStorage "theme" holds "system" | "light" | "dark"; anything else (older builds stored theme names) means "system"
const themeMq = window.matchMedia("(prefers-color-scheme: light)"), themeSubs = [];
const themePref = () => { const t = store.get("theme"); return t === "light" || t === "dark" ? t : "system"; };
function applyTheme() {
  const pref = themePref(), t = pref === "system" ? (themeMq.matches ? "light" : "dark") : pref;
  document.documentElement.dataset.theme = t;
  themeSubs.forEach(f => f(t, pref));
}
function setTheme(pref) { store.set("theme", pref); applyTheme(); }
const onTheme = f => themeSubs.push(f);          // f(theme, pref) runs after every change
themeMq.addEventListener("change", applyTheme);  // Windows switched light/dark
window.addEventListener("storage", e => { if (e.key === "theme" || e.key === null) applyTheme(); });  // the other window changed it
applyTheme();

// ---- right-click menus: ctxMenu(event, items) shows a menu at the pointer, ctxClose() hides it.
// An item is {label, act: () => …, hint?, danger?, disabled?, title?, items?: [submenu items]} or "-" for a divider.
// Falsy items are skipped, so callers can write `cond && {…}`. Pages register handlers with onCtx(selector, build):
// build(el, event) returns the items for the element under the pointer; return null to fall through to the next
// handler or the plain browser menu. The innermost element with a handler wins. Where several handlers match one
// element, the narrowest selector (fewest matches on the page) goes first, then the newest, so a broad handler
// such as "#chart [data-d]" never hides a narrower one such as "#chart .bar" on the same element.
// A text field (input, textarea, select, contenteditable) keeps the browser's edit menu: only a handler whose
// selector matches the field itself claims it, never one matching a row or page around it.
// While the menu is open it owns the keyboard, as the browser's own menu does: Escape closes only the menu.
// A click elsewhere, scrolling or the window losing focus also closes it.
const ctxHandlers = [];
function onCtx(selector, build) { ctxHandlers.push({selector, build}); }
let ctxEl = null;
function ctxClose() { if (ctxEl) { ctxEl.remove(); ctxEl = null; } }
function ctxMenu(ev, items, x, y) {
  ctxClose();
  items = (items || []).filter(Boolean);
  while (items[0] === "-") items.shift();
  while (items[items.length - 1] === "-") items.pop();
  if (!items.length) return;
  if (ev) { ev.preventDefault(); ev.stopPropagation(); x = ev.clientX; y = ev.clientY; }
  const m = document.createElement("div");
  m.className = "ctxm"; m.setAttribute("role", "menu");
  let prevSep = false;
  for (const it of items) {
    if (it === "-") { if (!prevSep) { const s = document.createElement("div"); s.className = "ctxsep"; m.appendChild(s); } prevSep = true; continue; }
    prevSep = false;
    const b = document.createElement("button");
    b.type = "button"; b.setAttribute("role", "menuitem");
    b.className = "ctxi" + (it.danger ? " danger" : "") + (it.items ? " sub" : "");
    b.disabled = !!it.disabled;
    if (it.title) b.title = it.title;
    b.innerHTML = `<span>${esc(it.label)}</span>${it.hint ? `<span class="ctxh">${esc(it.hint)}</span>` : it.items ? `<span class="ctxh">&#9656;</span>` : ""}`;
    if (it.items) b.addEventListener("click", e => { e.stopPropagation(); const r = b.getBoundingClientRect(); const keep = ctxEl; ctxEl = null; ctxMenu(null, it.items, r.right - 4, r.top); if (keep) keep.remove(); });
    else b.addEventListener("click", e => { e.stopPropagation(); ctxClose(); try { it.act && it.act(); } catch (err) { console.error(err); } });
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const W = innerWidth, H = innerHeight, r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, W - r.width - 4)) + "px";
  m.style.top = Math.max(4, Math.min(y, H - r.height - 4)) + "px";
  ctxEl = m;
  const first = m.querySelector(".ctxi:not(:disabled)"); if (first) first.focus({preventScroll: true});
}
const ctxField = t => t.closest("textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=range], [type=color], [type=file], [type=image])")
  || (t.isContentEditable ? t.closest("[contenteditable]") : null);
document.addEventListener("contextmenu", ev => {
  const field = ctxField(ev.target);
  for (let el = ev.target; el && el !== document; el = el.parentElement) {
    const hs = ctxHandlers.filter(h => el.matches(h.selector)).reverse();  // newest first
    if (hs.length > 1) { const n = new Map(hs.map(h => [h, document.querySelectorAll(h.selector).length])); hs.sort((a, b) => n.get(a) - n.get(b)); }
    for (const h of hs) { const items = h.build(el, ev); if (items) return ctxMenu(ev, items); }
    if (el === field) break;
  }
  ctxClose();
});
document.addEventListener("mousedown", e => { if (ctxEl && !ctxEl.contains(e.target)) ctxClose(); }, true);
window.addEventListener("keydown", e => {
  if (!ctxEl) return;
  e.stopImmediatePropagation();  // window capture runs before every page handler
  if (e.key === "Escape") { e.preventDefault(); ctxClose(); return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const list = [...ctxEl.querySelectorAll(".ctxi:not(:disabled)")], i = list.indexOf(document.activeElement);
    const n = list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]; if (n) n.focus();
  }
}, true);
window.addEventListener("blur", ctxClose);
window.addEventListener("resize", ctxClose);
document.addEventListener("scroll", ctxClose, true);
async function copyText(t) { try { await navigator.clipboard.writeText(String(t)); return true; } catch { return false; } }
