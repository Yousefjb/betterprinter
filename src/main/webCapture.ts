import readability from '@mozilla/readability/Readability.js?raw'
import { BrowserWindow, WebContentsView, session, type Session, type WebContents } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Area, WebState } from '../shared/api'
import type { WebBooks } from './webBook'

/** Our scripts run apart from the page's own, so a page can neither see nor change them. */
const PRIVATE_WORLD = 990
export const PARTITION = 'persist:web'

const PICKER = `(() => {
  if (window.__bp) return
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #b3261e;background:rgba(179,38,30,.18);display:none'
  const bp = window.__bp = { on: false, hidden: [], target: null }
  const at = (e) => document.elementFromPoint(e.clientX, e.clientY)
  const stop = (e) => { if (bp.on) { e.preventDefault(); e.stopImmediatePropagation() } }
  addEventListener('mousemove', (e) => {
    if (!bp.on) return
    const el = at(e)
    if (!el || el === document.body || el === document.documentElement) { box.style.display = 'none'; bp.target = null; return }
    if (!box.isConnected) document.documentElement.append(box)
    const r = el.getBoundingClientRect()
    Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
    bp.target = el
  }, true)
  for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup']) addEventListener(type, stop, true)
  addEventListener('click', (e) => {
    if (!bp.on) return
    stop(e)
    const el = bp.target
    if (!el) return
    bp.hidden.push([el, el.style.getPropertyValue('display'), el.style.getPropertyPriority('display')])
    el.style.setProperty('display', 'none', 'important')
    box.style.display = 'none'; bp.target = null
  }, true)
  bp.toggle = (on) => { bp.on = on; box.style.display = 'none' }
  bp.restore = () => { const last = bp.hidden.pop(); if (last) last[0].style.setProperty('display', last[1], last[2]) }
})()`

/** Loads pictures that only appear on scrolling, and stops bars that would repeat on every page. */
const SETTLE = `(async () => {
  for (const img of document.images) img.loading = 'eager'
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  for (let y = 0, n = 0; y < document.documentElement.scrollHeight && n < 60; y += innerHeight, n++) { scrollTo(0, y); await wait(40) }
  scrollTo(0, 0)
  const pending = [...document.images].filter((i) => !i.complete)
  await Promise.race([Promise.all(pending.map((i) => new Promise((r) => { i.onload = i.onerror = r }))), wait(8000)])
  for (const el of document.querySelectorAll('body *')) {
    const position = getComputedStyle(el).position
    if (position === 'fixed') el.style.setProperty('display', 'none', 'important')
    else if (position === 'sticky') el.style.setProperty('position', 'static', 'important')
  }
})()`

/** Main text size of a printed article, in points. Distances from the web page are scaled to it. */
const TEXT_SIZE = 11.5

/**
 * Measures the page as it looks on screen: the gap above each block, how far lists are indented, and
 * the line spacing. The article extractor drops the site's styling, and sites space things in too many
 * ways (margins, gaps, one list per bullet) to rebuild it from the page's code.
 */
const MEASURE = `(copy) => {
  const live = [...document.body.querySelectorAll('*')], copied = [...copy.body.querySelectorAll('*')]
  const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,pre,blockquote,figure,table,hr,dt,dd,div'
  const ownText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
  const isLeaf = (e) => e.matches(BLOCK) && !(e.matches('div') && !ownText(e))
    && (e.matches('pre,table,figure,hr') || (e.textContent.trim() && ![...e.querySelectorAll(BLOCK)].some((c) => c.textContent.trim())))
    && !e.parentElement.closest('pre,table,figure')
  const most = (values) => {
    const counts = new Map()
    for (const [value, weight] of values) counts.set(value, (counts.get(value) || 0) + weight)
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
  }
  const paragraphs = live.filter((e) => e.matches('p') && !e.closest('li') && e.textContent.trim().length > 40 && e.getClientRects().length)
  if (!paragraphs.length) return
  // Some sites set the size on spans inside the paragraph, so ask the element that holds the letters.
  const holder = (e) => { const w = document.createTreeWalker(e, 4); while (w.nextNode()) if (w.currentNode.data.trim().length > 1) return w.currentNode.parentElement; return e }
  const size = most(paragraphs.map((e) => [parseFloat(getComputedStyle(holder(e)).fontSize), e.textContent.length]))
  if (!(size > 0)) return
  const linesOf = (e) => { const range = document.createRange(); range.selectNodeContents(e); return new Set([...range.getClientRects()].filter((r) => r.height > size * 0.6).map((r) => Math.round(r.bottom / size / 0.8))).size }
  const rtl = getComputedStyle(paragraphs[0]).direction === 'rtl'
  const edge = (e) => { const r = e.getBoundingClientRect(); return Math.round(rtl ? -r.right : r.left) }
  const margin = most(paragraphs.map((e) => [edge(e), e.textContent.length]))
  const line = most(paragraphs.map((e) => [Math.round(e.getBoundingClientRect().height / Math.max(1, linesOf(e)) / size * 20) / 20, e.textContent.length]))
  if (line) copy.body.dataset.bpLine = line
  // A number or symbol that sits in the margin beside a paragraph, such as a footnote mark. It becomes
  // part of that paragraph, or it would end up on a line of its own.
  const labels = new Map()
  live.forEach((e, i) => {
    const text = e.textContent.trim()
    if (!text || text.length > 12 || e.matches('li, sup, sub') || !copied[i]) return
    const next = e.nextElementSibling
    const target = next && (isLeaf(next) ? next : [...next.querySelectorAll(BLOCK)].find(isLeaf))
    if (!target || target.textContent.trim().length <= text.length) return
    const a = e.getBoundingClientRect(), b = target.getBoundingClientRect()
    const beside = rtl ? a.left >= b.right - 2 : a.right <= b.left + 2
    const sameLine = a.top < b.top + size * 1.5 && a.bottom > b.top
    // Measured to the letters, because the space can be padding inside the paragraph as well.
    if (a.width && beside && sameLine) labels.set(e, { target, hang: Math.abs(edge(holder(target)) - edge(e)) / size })
  })
  const moves = [...labels].map(([e, { target, hang }]) => [copied[live.indexOf(e)], copied[live.indexOf(target)], hang])
  let above = null
  live.forEach((e, i) => {
    if (!copied[i] || copied[i].tagName !== e.tagName) return
    if (e.matches('ul,ol') && !e.parentElement.closest('ul,ol')) {
      const text = [...e.querySelectorAll('li')].find((l) => l.textContent.trim())
      if (text) copied[i].dataset.bpIndent = (edge(text.querySelector('p') || text) - margin) / size
      const marker = getComputedStyle(text || e).listStyleType
      if (marker !== 'none') copied[i].dataset.bpMarker = marker
    }
    if (!isLeaf(e) || labels.has(e)) return
    const r = e.getBoundingClientRect()
    if (!r.height) return
    // Blocks beside each other, such as columns, have no meaningful gap.
    if (above !== null && r.top >= above - 1) copied[i].dataset.bpGap = (r.top - above) / size
    above = r.bottom
  })
  for (const [label, target, hang] of moves) {
    const span = copy.createElement('span')
    span.dataset.bpLabel = '1'
    span.append(...label.childNodes)
    label.remove()
    target.prepend(span)
    target.dataset.bpHang = hang
  }
}`

const ARTICLE = `(() => {
  const module = { exports: {} };
  ${readability}
  ;const copy = document.cloneNode(true)
  ;(${MEASURE})(copy)
  const line = Number(copy.body.dataset.bpLine) || null
  // Elements hidden with the picker must not come back in the article.
  copy.querySelectorAll('[style*="display: none"]').forEach((e) => e.remove())
  const found = new module.exports(copy, { keepClasses: false }).parse()
  if (!found) return null
  const body = document.implementation.createHTMLDocument('').body
  body.innerHTML = found.content
  // The title is printed on its own, so drop the same heading from the text.
  const heading = body.querySelector('h1, h2')
  if (heading && heading.textContent.trim() === (found.title || '').trim()) heading.remove()
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
  for (const e of body.querySelectorAll('[data-bp-gap]')) {
    // An advert or picture that was left out would show up as a huge gap.
    const gap = clamp(Number(e.dataset.bpGap), 0, e.matches('h1,h2,h3,h4,h5,h6') ? 2.6 : 1.6)
    e.style.marginTop = (gap * ${TEXT_SIZE}).toFixed(1) + 'pt'
  }
  for (const e of body.querySelectorAll('[data-bp-indent]')) {
    e.style.paddingInlineStart = (clamp(Number(e.dataset.bpIndent), 1.4, 7) * ${TEXT_SIZE}).toFixed(1) + 'pt'
    if (/^[a-z-]+$/.test(e.dataset.bpMarker || '')) e.style.listStyleType = e.dataset.bpMarker
  }
  for (const e of body.querySelectorAll('[data-bp-hang]')) {
    e.style.position = 'relative'
    e.style.paddingInlineStart = (clamp(Number(e.dataset.bpHang), 1.2, 5) * ${TEXT_SIZE}).toFixed(1) + 'pt'
  }
  const dir = found.dir || document.documentElement.dir || getComputedStyle(document.body).direction
  return { title: found.title, byline: found.byline, content: body.innerHTML, lang: found.lang || document.documentElement.lang, dir, line: line && clamp(line, 1.3, 1.8) }
})()`

interface Article { title: string; byline: string | null; content: string; lang: string; dir: string; /** Line spacing of the page's own text. */ line: number | null }

const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function articleHtml({ title, byline, content, lang, dir, line }: Article): string {
  // Scripts are switched off in the window that shows this, and again here.
  return `<!doctype html><html lang="${escape(lang || 'en')}" dir="${dir === 'rtl' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src http: https: data:; style-src 'unsafe-inline'; font-src data:">
<title>${escape(title)}</title><style>
body { margin: 0; font: ${TEXT_SIZE}pt/${line ?? 1.55} Georgia, "Noto Naskh Arabic", "Geeza Pro", "Times New Roman", serif; color: #000; overflow-wrap: break-word }
h1, h2, h3, h4, h5, h6 { margin: 1.1em 0 0; line-height: 1.25; break-after: avoid } h1 { font-size: 19pt } h2 { font-size: 15pt } h3 { font-size: 12.5pt }
body > h1:first-child { margin: 0 0 .5em }
p, li { orphans: 2; widows: 2 }
/* Gaps measured on the web page are set on each block. These are for blocks that could not be measured. */
p, pre, table, figure, blockquote { margin: .8em 0 0 } ul, ol, li, div, section { margin-block: 0 } li p { margin-top: .25em } [data-bp-label] { position: absolute; inset-inline-start: 0 } ul, ol { padding-inline-start: 1.6em }
a { color: inherit } img, video, svg { max-width: 100%; height: auto; break-inside: avoid } figure { margin-inline: 0 }
figcaption { font-size: 9.5pt } blockquote { padding-inline-start: 1em; border-inline-start: 2px solid #999 }
pre { direction: ltr; text-align: left; white-space: pre-wrap; border: 1px solid #999; border-radius: 4px; padding: 8pt; font-size: 9pt }
pre, code { font-family: Menlo, Consolas, "DejaVu Sans Mono", monospace } code { font-size: .88em } pre code { font-size: inherit }
table { border-collapse: collapse; width: 100%; font-size: 9.5pt } td, th { border: 1px solid #999; padding: 3pt 5pt } iframe, button, form { display: none }
</style></head><body><h1>${escape(title)}</h1>${byline ? `<p><small>${escape(byline)}</small></p>` : ''}${content}</body></html>`
}

export function normaliseUrl(text: string): string {
  const typed = text.trim()
  const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/]+:\d+/.test(typed) ? typed : `https://${typed}`)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only web addresses starting with http or https can be opened.')
  return url.href
}

const fileName = (title: string): string => title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Web page'

/** Shows web pages inside the app and turns them into PDF books. */
export class WebCapture {
  private view: WebContentsView | null = null
  readonly web: Session
  private state: WebState = { url: '', title: '', loading: false, error: '', picking: false, hidden: 0 }

  constructor(
    private readonly window: BrowserWindow, private readonly folder: string,
    private readonly notify: (state: WebState) => void, private readonly onPdf: (file: string) => void
  ) {
    this.web = session.fromPartition(PARTITION)
    this.web.setPermissionRequestHandler((_contents, _permission, allow) => allow(false))
    this.web.on('will-download', (event, item) => {
      // A link to a PDF becomes a book. Everything else is refused.
      if (item.getMimeType() !== 'application/pdf') return event.preventDefault()
      const file = join(this.folder, `${fileName(item.getFilename().replace(/\.pdf$/i, ''))}.pdf`)
      item.setSavePath(file)
      this.update({ loading: true })
      item.once('done', (_event, result) => {
        this.update({ loading: false, error: result === 'completed' ? '' : 'The PDF could not be downloaded.' })
        if (result === 'completed') this.onPdf(file)
      })
    })
  }

  private update(change: Partial<WebState>): void {
    this.state = { ...this.state, ...change }
    this.notify(this.state)
  }

  private contents(): WebContents {
    if (this.view) return this.view.webContents
    this.view = new WebContentsView({ webPreferences: { session: this.web, sandbox: true, contextIsolation: true, nodeIntegration: false } })
    this.view.setBackgroundColor('#ffffff')
    const web = this.view.webContents
    const onlyWeb = (event: { preventDefault(): void }, url: string): void => { if (!/^https?:/i.test(url)) event.preventDefault() }
    web.on('will-navigate', (event) => onlyWeb(event, event.url))
    web.on('will-redirect', (event) => onlyWeb(event, event.url))
    web.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) void web.loadURL(url).catch(() => undefined)
      return { action: 'deny' }
    })
    web.on('did-start-loading', () => this.update({ loading: true, error: '' }))
    web.on('did-stop-loading', () => this.update({ loading: false, url: web.getURL(), title: web.getTitle() }))
    web.on('did-navigate', () => this.update({ picking: false, hidden: 0 }))
    web.on('did-fail-load', (_event, code, description, _url, main) => {
      // -3 means the load was replaced by another one, such as a download.
      if (main && code !== -3) this.update({ loading: false, error: `This page could not be opened (${description}).` })
    })
    return web
  }

  private run<T>(script: string): Promise<T> {
    return this.contents().executeJavaScriptInIsolatedWorld(PRIVATE_WORLD, [{ code: script }]) as Promise<T>
  }

  show(area: Area): void {
    this.contents()
    if (!this.view) return
    if (!this.window.contentView.children.includes(this.view)) this.window.contentView.addChildView(this.view)
    this.view.setBounds({ x: Math.round(area.x), y: Math.round(area.y), width: Math.round(area.width), height: Math.round(area.height) })
  }

  hide(): void {
    if (this.view) this.window.contentView.removeChildView(this.view)
  }

  async go(address: string): Promise<void> {
    let url: string
    try {
      url = normaliseUrl(address)
    } catch (error) {
      throw error instanceof TypeError ? new Error('That is not a web address.') : error
    }
    // Failures arrive through 'did-fail-load', which has a better description.
    await this.contents().loadURL(url).catch(() => undefined)
  }

  back(): void {
    this.contents().navigationHistory.goBack()
  }

  async pick(on: boolean): Promise<void> {
    await this.run(PICKER)
    await this.run(`window.__bp.toggle(${on})`)
    this.update({ picking: on })
  }

  async restore(): Promise<void> {
    await this.run(PICKER)
    await this.run('window.__bp.restore()')
  }

  /** Saves the page as it is now and returns the book made from it. */
  async capture(mode: 'article' | 'page', books: WebBooks): Promise<string> {
    const web = this.contents()
    if (!/^https?:/i.test(web.getURL())) throw new Error('Open a web page first.')
    await this.pick(false)
    if (mode === 'article') {
      const article = await this.run<Article | null>(ARTICLE)
      if (!article) throw new Error('No article was found on this page. Choose “Full page” instead.')
      const title = article.title || web.getTitle()
      return books.create(title, async (folder) => {
        await writeFile(join(folder, 'page.html'), articleHtml({ ...article, title }))
        return 'page.html'
      })
    }
    await this.run(SETTLE)
    await sleep(150)
    // Printing at A5 width makes most sites switch to their one-column phone design, which suits a book.
    return books.create(web.getTitle(), async (folder) => {
      await web.savePage(join(folder, 'page.mhtml'), 'MHTML')
      return 'page.mhtml'
    })
  }
}
