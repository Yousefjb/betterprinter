import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { setImmediate as breathe } from 'node:timers/promises'
import { detectDirection } from '../core/direction'
import { impose, type Direction, type Sheet } from '../core/imposition'
import type { Face } from '../core/layout'
import { pageKey } from '../core/pageKey'
import type { BookEdits, BookInfo, BookSettings, Method, PageItem, PrinterProfile, RawImage } from '../shared/types'
import { composeSides, measure, planContent, type Orientation, type PageContent } from './compose'
import { Pdfium, type PdfDocument } from './pdfium'
import { pageItems, preparePage, type PreparedPage } from './prepare'
import { testSheets } from './testSheets'

const PREPARED_LIMIT = 24
/** Pages read to guess the language. Spread out, because covers and prefaces can mislead. */
const LANGUAGE_SAMPLES = 12

interface OpenBook {
  info: BookInfo
  doc: PdfDocument
  prepared: Map<string, PreparedPage>
  contents: Map<string, PageContent>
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

  async open(path: string, password?: string): Promise<BookInfo> {
    const doc = this.lib.open(new Uint8Array(await readFile(path)), password)
    const pageCount = doc.pageCount
    if (!pageCount) {
      doc.close()
      throw new Error('This PDF has no pages.')
    }
    const sizes = Array.from({ length: pageCount }, (_, i) => doc.withPage(i, (p) => ({ width: p.width, height: p.height })))
    const info: BookInfo = { id: randomUUID(), path, title: basename(path, extname(path)), pageCount, sizes, direction: this.directionOf(doc) }
    this.books.set(info.id, { info, doc, prepared: new Map(), contents: new Map() })
    return info
  }

  close(id: string): void {
    const book = this.books.get(id)
    if (!book) return
    for (const { doc } of book.prepared.values()) doc.close()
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

  private prepared(book: OpenBook, index: number, edits: BookEdits, settings: BookSettings): PreparedPage {
    const key = pageKey(index, edits, settings)
    let page = book.prepared.get(key)
    if (page) book.prepared.delete(key)
    else page = preparePage(this.lib, book.doc, index, edits, settings)
    book.prepared.set(key, page)
    if (book.prepared.size > PREPARED_LIMIT) {
      const [oldest, stale] = book.prepared.entries().next().value as [string, PreparedPage]
      stale.doc.close()
      book.prepared.delete(oldest)
    }
    return page
  }

  /** Draws one page `width` pixels wide. Without `edits` it shows the original. */
  page(id: string, index: number, width: number, edits: BookEdits | null, settings: BookSettings): { image: RawImage; method: Method } {
    const book = this.get(id)
    const { doc, method, at } = edits
      ? { ...this.prepared(book, index, edits, settings), at: 0 }
      : { doc: book.doc, method: 'original' as const, at: index }
    const image = doc.withPage(at, (p) => p.render(Math.round(width), Math.max(1, Math.round((width * p.height) / p.width))))
    return { method, image: edits ? asPrinted(image, settings) : image }
  }

  items(id: string, index: number): PageItem[] {
    return this.get(id).doc.withPage(index, pageItems)
  }

  /** Works out which part of every page to print. The first run visits each page, so it reports progress. */
  private async content(book: OpenBook, edits: BookEdits, settings: BookSettings, progress?: Progress): Promise<ReturnType<typeof planContent>> {
    const contents: PageContent[] = []
    for (const [done, index] of edits.order.entries()) {
      const key = pageKey(index, edits, settings)
      let content = book.contents.get(key)
      if (!content) {
        content = this.prepared(book, index, edits, settings).doc.withPage(0, measure)
        book.contents.set(key, content)
        progress?.(done + 1, edits.order.length)
        await breathe() // Lets other requests, such as showing a page, go first.
      }
      contents.push(content)
    }
    return planContent(contents, settings)
  }

  private async compose(
    id: string, edits: BookEdits, settings: BookSettings, sheets: Sheet[], face: Face, orientation: Orientation, progress?: Progress
  ): Promise<PdfDocument> {
    const book = this.get(id)
    const { boxes, scale } = await this.content(book, edits, settings, progress)
    return composeSides(this.lib, sheets.map((s) => ({ side: s[face], face })), (number) => {
      const { doc } = this.prepared(book, edits.order[number], edits, settings)
      return { doc, index: 0, box: boxes[number] }
    }, scale, settings, orientation)
  }

  /** Draws one side of one sheet the way it will be read. */
  async side(id: string, edits: BookEdits, settings: BookSettings, sheet: number, face: Face, width: number, progress?: Progress): Promise<RawImage> {
    const chosen = impose(edits.order.length, settings)[sheet]
    if (!chosen) throw new Error('That sheet does not exist.')
    const doc = await this.compose(id, edits, settings, [chosen], face, 'spread', progress)
    try {
      return asPrinted(doc.withPage(0, (p) => p.render(Math.round(width), Math.round((width * p.height) / p.width))), settings)
    } finally {
      doc.close()
    }
  }

  /** Writes the PDF that goes to the printer: one side of the given sheets, in the order the printer needs. */
  async write(id: string, edits: BookEdits, settings: BookSettings, sheets: number[], face: Face, profile: PrinterProfile, file: string): Promise<void> {
    const all = impose(edits.order.length, settings)
    const chosen = sheets.map((n) => all[n])
    if (face === 'back' && profile.reverseBacks) chosen.reverse()
    const doc = await this.compose(id, edits, settings, chosen, face, face === 'back' && profile.flipBacks ? 'portrait-flipped' : 'portrait')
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
