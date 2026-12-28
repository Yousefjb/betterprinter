import { app, BrowserWindow, type Session } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPlain, type BlockFormat, type WebEdits } from '../core/format'
import { BLOCK_PREFIX, blockColor } from '../engine/webPositions'
import type { WebBlock } from '../shared/types'

/** Our scripts run apart from the page's own, so a page can neither see nor change them. */
const PRIVATE_WORLD = 990
/** Half an A4 sheet, in inches. */
const A5 = { width: 148 / 25.4, height: 210 / 25.4 }
const MARGINS = { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }

/** Numbers every block of the page, so edits and clicks can refer to it. */
const NUMBER_BLOCKS = `(() => {
  const shown = (e) => e.getClientRects().length > 0
  const inline = (e) => /^(inline|contents|ruby)/.test(getComputedStyle(e).display)
  const whole = (e) => e.matches('pre, svg, video, canvas, hr') || (e.matches('img') && !e.closest('p, li, h1, h2, h3'))
    || (e.matches('table') && !e.querySelector('table, p + p, ul, ol') && e.textContent.length < 3000)
  const blocks = []
  const visit = (e) => {
    if (e.matches('script, style, noscript, template, link, meta') || !shown(e)) return
    const ownText = [...e.childNodes].some((n) => (n.nodeType === 3 && n.data.trim()) || (n.nodeType === 1 && inline(n) && !n.matches('img, svg') && n.textContent.trim()))
    if (whole(e) || (ownText && !inline(e)) || (e.matches('p, h1, h2, h3, h4, h5, h6') && e.querySelector('img'))) { blocks.push(e); return }
    for (const child of e.children) visit(child)
  }
  visit(document.body)
  const result = blocks.map((e, i) => {
    e.id = '${BLOCK_PREFIX}' + i
    const mark = e.querySelector('[data-bp-label]')
    const text = ((mark ? mark.textContent + ' ' : '') + [...e.childNodes].filter((n) => n !== mark).map((n) => n.textContent).join('')).replace(/\\s+/g, ' ').trim()
    return { id: e.id, tag: e.closest('li') && e.matches('p') ? 'li' : e.tagName.toLowerCase(), text: text.length > 60 ? text.slice(0, 60).trimEnd() + '…' : text }
  })
  for (const name of ['style', 'outlines']) {
    const style = document.createElement('style')
    style.id = '${BLOCK_PREFIX}' + name
    document.head.append(style)
  }
  return result
})()`

/** Style rules for the edits. They change how blocks look and never touch the words. */
export function editRules({ removed, formats }: WebEdits, blocks: WebBlock[]): string {
  const known = new Map(blocks.map((b) => [b.id, b]))
  const rules = removed.filter((id) => known.has(id)).map((id) => `#${id} { display: none !important }`)
  for (const [id, format] of Object.entries(formats)) {
    const block = known.get(id)
    if (!block || isPlain(format)) continue
    const own: string[] = []
    const inner: string[] = []
    const picture = /^(img|svg|video|canvas)$/.test(block.tag)
    // Zoom also scales text whose size is set deeper inside the block, and still wraps it to the page.
    if (format.size !== 1) own.push(picture ? `width: ${Math.min(100, Math.round(format.size * 100))}% !important; height: auto !important` : `zoom: ${format.size}`)
    if (format.bold !== null) inner.push(`font-weight: ${format.bold ? 700 : 400} !important`)
    if (format.italic !== null) inner.push(`font-style: ${format.italic ? 'italic' : 'normal'} !important`)
    if (format.align) own.push(picture ? pictureAlign(format.align) : `text-align: ${format.align} !important`)
    if (format.line !== 1) inner.push(`line-height: calc(var(--${id}-line, 1.5) * ${format.line}) !important`)
    if (format.above) own.push(`margin-top: calc(var(--${id}-gap, 0px) + ${format.above}pt) !important`)
    if (own.length) rules.push(`#${id} { ${own.join('; ')} }`)
    if (inner.length) rules.push(`#${id}, #${id} * { ${inner.join('; ')} }`)
  }
  return rules.join('\n')
}

const pictureAlign = (align: BlockFormat['align']): string =>
  `display: block !important; margin-inline: ${align === 'center' ? 'auto' : align === 'end' ? 'auto 0' : '0 auto'} !important`

interface Source { window: BrowserWindow; blocks: WebBlock[]; folder: string; title: string; renders: number; queue: Promise<unknown> }

/** Books made from web pages. The page is kept open out of sight and printed again after every edit. */
export class WebBooks {
  private readonly sources = new Map<string, Source>()
  private readonly folder: string

  constructor(private readonly web: Session) {
    this.folder = join(app.getPath('userData'), 'web-books')
  }

  /** Clears what an earlier run of the app left behind. Print jobs keep their own copies. */
  async start(): Promise<void> {
    await rm(this.folder, { recursive: true, force: true })
  }

  /** Opens a saved page. `write` puts it in the given folder and returns its file name. */
  async create(title: string, write: (folder: string) => Promise<string>): Promise<string> {
    const id = randomUUID()
    const folder = join(this.folder, id)
    await mkdir(folder, { recursive: true })
    const file = await write(folder)
    const window = new BrowserWindow({
      show: false, width: 700, height: 900,
      webPreferences: { session: this.web, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
    })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    try {
      await window.loadFile(join(folder, file))
      const blocks = await window.webContents.executeJavaScriptInIsolatedWorld(PRIVATE_WORLD, [{ code: NUMBER_BLOCKS }]) as WebBlock[]
      this.sources.set(id, { window, blocks, folder, title, renders: 0, queue: Promise.resolve() })
      return id
    } catch (error) {
      window.destroy()
      throw error
    }
  }

  /** Lays the page out with the given edits and returns the new PDF. */
  render(id: string, edits: WebEdits): Promise<{ file: string; outlines: string; title: string; blocks: WebBlock[] }> {
    const source = this.sources.get(id)
    if (!source) return Promise.reject(new Error('This web page is no longer open. Make the book again.'))
    // One at a time, or a quick second edit would change the page while the first is being printed.
    const result = source.queue.then(async () => {
      const css = JSON.stringify(editRules(edits, source.blocks))
      await source.window.webContents.executeJavaScriptInIsolatedWorld(PRIVATE_WORLD, [{ code: `(() => {
        const style = document.getElementById('${BLOCK_PREFIX}style')
        style.textContent = ''
        for (const e of document.querySelectorAll('[id^="${BLOCK_PREFIX}"]')) if (e.tagName !== 'STYLE') {
          const look = getComputedStyle(e), root = document.documentElement.style
          root.setProperty('--' + e.id + '-gap', look.marginTop)
          root.setProperty('--' + e.id + '-line', parseFloat(look.lineHeight) / parseFloat(look.fontSize) || 1.3)
        }
        style.textContent = ${css}
      })()` }])
      const print = (): Promise<Buffer> => source.window.webContents.printToPDF({
        pageSize: A5, margins: MARGINS, printBackground: true, scale: Math.min(2, Math.max(0.3, edits.textSize))
      })
      const name = join(source.folder, String(++source.renders))
      await writeFile(`${name}.pdf`, await print())
      // Outlines and colours take no space, so this copy breaks into pages at exactly the same places.
      await this.outline(source, true)
      try {
        await writeFile(`${name}-outlines.pdf`, await print())
      } finally {
        await this.outline(source, false)
      }
      return { file: `${name}.pdf`, outlines: `${name}-outlines.pdf`, title: source.title, blocks: source.blocks }
    })
    source.queue = result.catch(() => undefined)
    return result
  }

  /** Gives every block an outline in its own colour, and hides all other colours. */
  private async outline(source: Source, on: boolean): Promise<void> {
    const rules = on ? [
      '*, *::before, *::after { color: transparent !important; background: none !important; border-color: transparent !important; box-shadow: none !important; outline: none !important; text-decoration-color: transparent !important }',
      ...source.blocks.map((b, n) => `#${b.id} { outline: 1px solid ${blockColor(n)} !important; outline-offset: -1px !important }`)
    ].join('\n') : ''
    await source.window.webContents.executeJavaScriptInIsolatedWorld(PRIVATE_WORLD, [
      { code: `document.getElementById('${BLOCK_PREFIX}outlines').textContent = ${JSON.stringify(rules)}` }
    ])
  }

  close(id: string): void {
    const source = this.sources.get(id)
    this.sources.delete(id)
    source?.window.destroy()
  }
}
