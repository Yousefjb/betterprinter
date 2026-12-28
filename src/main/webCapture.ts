import readability from '@mozilla/readability/Readability.js?raw'
import { BrowserWindow, WebContentsView, session, type Session, type WebContents } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Area, WebState } from '../shared/api'

/** Our scripts run apart from the page's own, so a page can neither see nor change them. */
const PRIVATE_WORLD = 990
const PARTITION = 'persist:web'
/** Half an A4 sheet, in inches. */
const A5 = { width: 148 / 25.4, height: 210 / 25.4 }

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

const ARTICLE = `(() => {
  const module = { exports: {} };
  ${readability}
  ;const copy = document.cloneNode(true)
  // Elements hidden with the picker must not come back in the article.
  copy.querySelectorAll('[style*="display: none"]').forEach((e) => e.remove())
  const found = new module.exports(copy, { keepClasses: false }).parse()
  if (!found) return null
  // The title is printed on its own, so drop the same heading from the text.
  const body = document.implementation.createHTMLDocument('')
  body.body.innerHTML = found.content
  const heading = body.querySelector('h1, h2')
  if (heading && heading.textContent.trim() === (found.title || '').trim()) heading.remove()
  found.content = body.body.innerHTML
  const dir = found.dir || document.documentElement.dir || getComputedStyle(document.body).direction
  return { title: found.title, byline: found.byline, content: found.content, lang: found.lang || document.documentElement.lang, dir }
})()`

interface Article { title: string; byline: string | null; content: string; lang: string; dir: string }

const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function articleHtml({ title, byline, content, lang, dir }: Article): string {
  // Scripts are switched off in the window that shows this, and again here.
  return `<!doctype html><html lang="${escape(lang || 'en')}" dir="${dir === 'rtl' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src http: https: data:; style-src 'unsafe-inline'; font-src data:">
<title>${escape(title)}</title><style>
body { margin: 0; font: 11.5pt/1.55 Georgia, "Noto Naskh Arabic", "Geeza Pro", "Times New Roman", serif; color: #000; overflow-wrap: break-word }
h1 { font-size: 19pt; line-height: 1.25 } h2 { font-size: 15pt } h3 { font-size: 12.5pt } h1, h2, h3, h4 { break-after: avoid }
p, li { orphans: 2; widows: 2 } a { color: inherit } img, video, svg { max-width: 100%; height: auto; break-inside: avoid } figure { margin: 1em 0 }
figcaption { font-size: 9.5pt } blockquote { margin: 1em 0; padding-inline-start: 1em; border-inline-start: 2px solid #999 }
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
  private readonly web: Session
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

  /** Makes an A5 PDF, so text prints at the size it was laid out instead of being shrunk from A4. */
  async capture(mode: 'article' | 'page', textSize: number): Promise<string> {
    const web = this.contents()
    if (!/^https?:/i.test(web.getURL())) throw new Error('Open a web page first.')
    await this.pick(false)
    const margins = { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    const scale = Math.min(1.6, Math.max(0.5, textSize))
    await mkdir(this.folder, { recursive: true })
    let pdf: Buffer
    let title = web.getTitle()
    if (mode === 'article') {
      const article = await this.run<Article | null>(ARTICLE)
      if (!article) throw new Error('No article was found on this page. Choose “Full page” instead.')
      title = article.title || title
      const temporary = join(this.folder, 'article.html')
      await writeFile(temporary, articleHtml({ ...article, title }))
      const reader = new BrowserWindow({
        show: false, width: 700, height: 900,
        webPreferences: { session: this.web, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
      })
      try {
        await reader.loadFile(temporary)
        pdf = await reader.webContents.printToPDF({ pageSize: A5, margins, scale, printBackground: true })
      } finally {
        reader.destroy()
      }
    } else {
      await this.run(SETTLE)
      await sleep(150)
      // Laying out at A5 width makes most sites switch to their one-column phone design, which suits a book.
      pdf = await web.printToPDF({ pageSize: A5, margins, scale: scale * 0.8, printBackground: true })
    }
    const file = join(this.folder, `${fileName(title)}.pdf`)
    await writeFile(file, pdf)
    return file
  }
}
