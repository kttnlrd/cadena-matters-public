// CadenaX's page text talks about MatterX and the local OneDrive folder. Rather than edit app.html (kept as CadenaX
// ships it, see ../PATCHES.md), the words are swapped in the page as it renders: text and the title, placeholder
// and aria-label attributes. Form values and anything typed are left alone.
const SWAPS: [RegExp, string][] = [
  [/\bLocal folder\b/g, 'SharePoint'],
  [/\bMatterX\b(?!-)/g, 'Cadena Matters'],
]
const ATTRS = ['title', 'placeholder', 'aria-label']
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION'])

export function swapText(s: string): string {
  let out = s
  for (const [re, to] of SWAPS) out = out.replace(re, to)
  return out
}
const needs = (s: string | null) => !!s && (s.includes('MatterX') || s.includes('Local folder'))

function fixNode(n: Node): void {
  if (n.nodeType === Node.TEXT_NODE) {
    if (needs(n.nodeValue) && !SKIP.has(n.parentElement?.tagName ?? '')) n.nodeValue = swapText(n.nodeValue!)
    return
  }
  if (n.nodeType !== Node.ELEMENT_NODE) return
  const el = n as Element
  if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return
  for (const a of ATTRS) { const v = el.getAttribute(a); if (needs(v)) el.setAttribute(a, swapText(v!)) }
  for (const c of Array.from(el.childNodes)) fixNode(c)
}

export function startWording(root: Node = document.body): void {
  fixNode(root)
  if (document.title.includes('MatterX')) document.title = swapText(document.title)
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') m.addedNodes.forEach(fixNode)
      else fixNode(m.target)
    }
  }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
}
