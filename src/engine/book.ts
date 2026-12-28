import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { setImmediate as breathe } from 'node:timers/promises'
import { detectDirection } from '../core/direction'
import { impose, type Direction, type Sheet } from '../core/imposition'
import type { Face } from '../core/layout'
import { pageKey } from '../core/pageKey'
import type { BookEdits, BookInfo, BookPage, BookSettings, Method, PageItem, PrinterProfile, RawImage } from '../shared/types'
import { composeSides, measure, planContent, type Orientation, type PageContent, type PlacedPage } from './compose'
import type { Rect } from './geometry'
import { Pdfium, type PdfDocument } from './pdfium'
import { preparePage, type PreparedPage } from './prepare'
import { WebPositions } from './webPositions'
import { testSheets } from './testSheets'

const PREPARED_LIMIT = 24
/** Pages read to guess the language. Spread out, because covers and prefaces can mislead. */
const LANGUAGE_SAMPLES = 12
const MARK_DPI = 30

interface OpenBook {
  info: BookInfo
  doc: PdfDocument
  prepared: PreparedCache
  contents: Map<string, PageContent>
  positions: WebPositions | null
}

/** Remembers recently prepared pages. A page is only closed once nobody is using it. */
class PreparedCache {
  private readonly pages = new Map<string, { page: Promise<PreparedPage>; users: number }>()

  async use<T>(key: string, make: () => Promise<PreparedPage>, action: (page: PreparedPage) => T | Promise<T>): Promise<T> {
    let entry = this.pages.get(key)
    if (!entry) {
      entry = { page: make(), users: 0 }
      entry.page.catch(() => this.pages.delete(key))
    }
    // Moves the page to the end, so the least recently used one is always first.
    this.pages.delete(key)
    this.pages.set(key, entry)
    entry.users++
    try {
      return await action(await entry.page)
    } finally {
      entry.users--
      this.trim(PREPARED_LIMIT)
    }
  }

  private trim(limit: number): void {
    for (const [key, entry] of this.pages) {
      if (this.pages.size <= limit) return
      if (entry.users) continue
      this.pages.delete(key)
      void entry.page.then((p) => p.doc.close(), () => undefined)
    }
  }

  clear(): void {
    this.trim(0)
  }
}

export type Progress = (done: number, total: number) => void

/** Shows a picture the way a black and white print will look. */
function asPrinted(image: RawImage, settings: BookSettings): RawImage {
  if (!settings.blackAndWhite) return image
  const { data } = image
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8
  return image
}

/** Everything the app does with PDF files. Runs in its own process, so a broken file cannot take the app down. */
export class BookEngine {
  private readonly books = new Map<string, OpenBook>()

  private constructor(private readonly lib: Pdfium) {}

  static async start(): Promise<BookEngine> {
    return new BookEngine(await Pdfium.load())
  }

  /** `outlines` is the hidden copy of a web book that tells its blocks apart. */
  async open(path: string, password?: string, outlines?: string): Promise<BookInfo> {
    const doc = this.lib.open(new Uint8Array(await readFile(path)), password)
    const pageCount = doc.pageCount
    if (!pageCount) {
      doc.close()
      throw new Error('This PDF has no pages.')
    }
    const sizes = Array.from({ length: pageCount }, (_, i) => doc.withPage(i, (p) => ({ width: p.width, height: p.height })))
    const info: BookInfo = { id: randomUUID(), path, title: basename(path, extname(path)), pageCount, sizes, direction: this.directionOf(doc) }
    let positions: WebPositions | null = null
    if (outlines) {
      const copy = this.lib.open(new Uint8Array(await readFile(outlines)))
      positions = WebPositions.read(copy)
      copy.close()
    }
    if (positions) {
      const mark = (i: number): string => createHash('sha1').update(doc.withPage(i, (p) => p.renderAt(MARK_DPI)).data).digest('base64')
      info.web = { source: '', blocks: [], marks: sizes.map((_, i) => mark(i)) }
    }
    this.books.set(info.id, { info, doc, prepared: new PreparedCache(), contents: new Map(), positions })
    return info
  }

  close(id: string): void {
    const book = this.books.get(id)
    if (!book) return
    book.prepared.clear()
    book.doc.close()
    this.books.delete(id)
  }

  private get(id: string): OpenBook {
    const book = this.books.get(id)
    if (!book) throw new Error('This book is no longer open.')
    return book
  }

  private directionOf(doc: PdfDocument): Direction {
    const setting = this.lib.scratch(16, (p) => {
      const length = this.lib.api.FPDF_VIEWERREF_GetName(doc.handle, 'Direction', p, 16)
      return new TextDecoder().decode(this.lib.heap.slice(p, p + Math.max(0, length - 1)))
    })
    if (setting === 'R2L') return 'rtl'
    const step = Math.max(1, Math.floor(doc.pageCount / LANGUAGE_SAMPLES))
    let text = ''
    for (let i = 0; i < doc.pageCount; i += step) text += doc.withPage(i, (p) => p.textOf())
    return detectDirection(text)
  }

  private use<T>(book: OpenBook, index: number, edits: BookEdits, settings: BookSettings, action: (page: PreparedPage) => T | Promise<T>): Promise<T> {
    const { positions } = book
    const blockOf = positions ? (rect: Rect): string | undefined => positions.blockAt(index, rect) : undefined
    return book.prepared.use(pageKey(index, edits, settings), () => preparePage(this.lib, book.doc, index, edits, settings, blockOf), action)
  }

  /** Draws one page `width` pixels wide. Without `edits` it shows the original. */
  async page(
    id: string, index: number, width: number, edits: BookEdits | null, settings: BookSettings, part = 0
  ): Promise<{ image: RawImage; method: Method }> {
    const book = this.get(id)
    const draw = (doc: PdfDocument, at: number): RawImage =>
      doc.withPage(at, (p) => p.render(Math.round(width), Math.max(1, Math.round((width * p.height) / p.width))))
    if (!edits) return { method: 'original', image: draw(book.doc, index) }
    return this.use(book, index, edits, settings, ({ doc, method }) =>
      ({ method, image: asPrinted(draw(doc, Math.min(part, doc.pageCount - 1)), settings) }))
  }

  /** Everything on a page where it is after the edits, and what was removed from it. */
  items(id: string, index: number, edits: BookEdits, settings: BookSettings): Promise<PageItem[]> {
    return this.use(this.get(id), index, edits, settings, ({ items }) => items)
  }

  /** The pages of the finished book. Only a page with reformatted text can turn into several. */
  async pages(id: string, edits: BookEdits, settings: BookSettings): Promise<BookPage[]> {
    const book = this.get(id)
    const pages: BookPage[] = []
    for (const source of edits.order) {
      const parts = Object.keys(edits.formats[source] ?? {}).length
        ? await this.use(book, source, edits, settings, ({ doc }) => doc.pageCount) : 1
      for (let part = 0; part < parts; part++) pages.push({ source, part })
    }
    return pages
  }

  /** Works out which part of every page to print. The first run visits each page, so it reports progress. */
  private async content(
    book: OpenBook, pages: BookPage[], edits: BookEdits, settings: BookSettings, progress?: Progress
  ): Promise<ReturnType<typeof planContent>> {
    const contents: PageContent[] = []
    for (const [done, { source, part }] of pages.entries()) {
      const key = `${pageKey(source, edits, settings)} ${part}`
      let content = book.contents.get(key)
      if (!content) {
        content = await this.use(book, source, edits, settings, ({ doc }) => doc.withPage(part, measure))
        book.contents.set(key, content)
        progress?.(done + 1, pages.length)
        await breathe() // Lets other requests, such as showing a page, go first.
      }
      contents.push(content)
    }
    return planContent(contents, settings)
  }

  private async compose(
    id: string, edits: BookEdits, settings: BookSettings, pick: (all: Sheet[]) => Sheet[], face: Face, orientation: Orientation, progress?: Progress
  ): Promise<PdfDocument> {
    const book = this.get(id)
    const pages = await this.pages(id, edits, settings)
    const sheets = pick(impose(pages.length, settings))
    const { boxes, scale } = await this.content(book, pages, edits, settings, progress)
    // Every page stays open until the side it is on has been drawn.
    const done: (() => void)[] = []
    try {
      return await composeSides(this.lib, sheets.map((s) => ({ side: s[face], face })), (number) => new Promise<PlacedPage>((resolve, reject) => {
        while (done.length > 2) done.shift()?.()
        this.use(book, pages[number].source, edits, settings, ({ doc }) => new Promise<void>((release) => {
          done.push(release)
          resolve({ doc, index: pages[number].part, box: boxes[number] })
        })).catch(reject)
      }), scale, settings, orientation)
    } finally {
      for (const release of done) release()
    }
  }

  /** Draws one side of one sheet the way it will be read. */
  async side(id: string, edits: BookEdits, settings: BookSettings, sheet: number, face: Face, width: number, progress?: Progress): Promise<RawImage> {
    const doc = await this.compose(id, edits, settings, (all) => {
      if (!all[sheet]) throw new Error('That sheet does not exist.')
      return [all[sheet]]
    }, face, 'spread', progress)
    try {
      return asPrinted(doc.withPage(0, (p) => p.render(Math.round(width), Math.round((width * p.height) / p.width))), settings)
    } finally {
      doc.close()
    }
  }

  /** Writes the PDF that goes to the printer: one side of the given sheets, in the order the printer needs. */
  async write(id: string, edits: BookEdits, settings: BookSettings, sheets: number[], face: Face, profile: PrinterProfile, file: string): Promise<void> {
    const doc = await this.compose(id, edits, settings, (all) => {
      const chosen = sheets.map((n) => all[n])
      return face === 'back' && profile.reverseBacks ? chosen.reverse() : chosen
    }, face, face === 'back' && profile.flipBacks ? 'portrait-flipped' : 'portrait')
    try {
      await writeFile(file, doc.save())
    } finally {
      doc.close()
    }
  }

  async writeTest(face: Face, file: string): Promise<void> {
    const doc = testSheets(this.lib, face)
    try {
      await writeFile(file, doc.save())
    } finally {
      doc.close()
    }
  }
}
