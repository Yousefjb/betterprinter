import type { Binding, Direction, Side } from '../core/imposition'
import {
  A4, NUMBER_SIZE, SPREAD, TO_PORTRAIT, TO_PORTRAIT_FLIPPED, commonContent, fit, printableArea, spineSide,
  type Face, type Margins
} from '../core/layout'
import { pageNumber, type PageNumbers } from '../core/pageNumbers'
import { height, intersect, multiply, union, width, type Matrix, type Rect } from './geometry'
import type { Bitmap, PdfDocument, PdfPage, Pdfium } from './pdfium'
import { drawText, loadArabicFont } from './text'

export interface PageLayout {
  binding: Binding
  direction: Direction
  margins: Margins
  trimMargins: boolean
  pageNumbers: PageNumbers
}

/** Where a source page's content sits, in displayed coordinates. */
export interface PageContent { page: Rect; /** Area with ink on it, or null when the page is empty. */ ink: Rect | null }

export interface PlacedSide { side: Side; face: Face }
/** "spread" is for the screen. The other two are the portrait paper that goes to the printer. */
export type Orientation = 'spread' | 'portrait' | 'portrait-flipped'

const MEASURE_DPI = 60
const PAPER_WHITE = 245
/** Trimming margins may enlarge the text by at most this much compared with fitting the whole page. */
const MAX_TRIM_ZOOM = 1.35

export function inkBounds(bitmap: Bitmap): { left: number; top: number; right: number; bottom: number } | null {
  let left = bitmap.width, right = -1, top = bitmap.height, bottom = -1
  for (let y = 0; y < bitmap.height; y++) {
    for (let x = 0; x < bitmap.width; x++) {
      const i = (y * bitmap.width + x) * 4
      if (Math.min(bitmap.data[i], bitmap.data[i + 1], bitmap.data[i + 2]) >= PAPER_WHITE) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  return right < 0 ? null : { left, top, right: right + 1, bottom: bottom + 1 }
}

export function measure(page: PdfPage): PageContent {
  const full = { left: 0, bottom: 0, right: page.width, top: page.height }
  const bitmap = page.renderAt(MEASURE_DPI)
  const found = inkBounds(bitmap)
  if (!found) return { page: full, ink: null }
  const sx = page.width / bitmap.width
  const sy = page.height / bitmap.height
  const pad = 2
  const ink = intersect(full, {
    left: found.left * sx - pad, right: found.right * sx + pad,
    bottom: page.height - found.bottom * sy - pad, top: page.height - found.top * sy + pad
  })
  return { page: full, ink }
}

/**
 * Chooses the part of each page to print and one scale for the whole book, so text keeps the same
 * size and starts at the same height from page to page. Left and right pages have their side margins
 * measured apart, because these often differ.
 */
export function planContent(contents: PageContent[], layout: PageLayout): { boxes: Rect[]; scale: number } {
  const area = printableArea('left', 'right', layout.margins, layout.pageNumbers.position !== 'none')
  const scaleFor = (box: Rect): number => fit(box, area)[0]
  if (!layout.trimMargins) {
    return { boxes: contents.map((c) => c.page), scale: Infinity }
  }
  const inked = contents.flatMap(({ ink }, i) => (ink ? [{ ink, parity: i % 2 }] : []))
  const everyPage = commonContent(inked.map((c) => c.ink))
  const common = [0, 1].map((parity) => {
    const own = inked.filter((c) => c.parity === parity).map((c) => c.ink)
    // One or two pages say little about the book's margins: a half-empty last page would be centred.
    const sides = own.length >= 3 ? commonContent(own) : everyPage
    // Text starts at the same height on every page, so only the left and right edges may differ.
    return sides && everyPage && { ...sides, top: everyPage.top, bottom: everyPage.bottom }
  })
  const boxes = contents.map(({ page, ink }, i) => {
    const shared = common[i % 2] ?? page
    return intersect(page, ink ? union(shared, ink) : shared) ?? page
  })
  const shared = common.filter((c) => c !== null)
  const largestPage = contents.map((c) => c.page).reduce((a, b) => (width(b) * height(b) > width(a) * height(a) ? b : a))
  const scale = Math.min(...shared.map(scaleFor), scaleFor(largestPage) * MAX_TRIM_ZOOM)
  return { boxes, scale }
}

/** A book page ready to be placed: page `index` of `doc`, of which `box` is printed. */
export interface PlacedPage { doc: PdfDocument; index: number; box: Rect }

/** Builds a PDF with one paper side per page. `pageAt(n)` gives book page `n`, counted from 0. */
export async function composeSides(
  lib: Pdfium, sides: PlacedSide[], pageAt: (number: number) => PlacedPage | Promise<PlacedPage>,
  scale: number, layout: PageLayout, orientation: Orientation
): Promise<PdfDocument> {
  const out = lib.create()
  const turn: Matrix = orientation === 'spread' ? [1, 0, 0, 1, 0, 0] : orientation === 'portrait' ? TO_PORTRAIT : TO_PORTRAIT_FLIPPED
  const numbered = layout.pageNumbers.position !== 'none'
  const arabicFont = numbered && layout.pageNumbers.arabicDigits && layout.direction === 'rtl' ? loadArabicFont(out) : null
  // Without a font for them, plain digits are better than empty boxes.
  const numbers = { ...layout.pageNumbers, arabicDigits: arabicFont !== null }
  const paper = orientation === 'spread' ? SPREAD : A4
  for (const { side, face } of sides) {
    const ready = {
      left: side.left === null ? null : await pageAt(side.left),
      right: side.right === null ? null : await pageAt(side.right)
    }
    out.addPage(paper.width, paper.height, (sheet) => {
      for (const half of ['left', 'right'] as const) {
        const number = side[half]
        if (number === null) continue
        const placed = ready[half] as PlacedPage
        const spine = spineSide(layout.binding, layout.direction, face, half)
        const area = printableArea(half, spine, layout.margins, numbered)
        // PDFium's copy is already straightened and cropped, so its coordinates are the displayed ones.
        const matrix = multiply(fit(placed.box, area, scale), turn)
        const copy = lib.api.FPDF_NewXObjectFromPage(out.handle, placed.doc.handle, placed.index)
        if (!copy) throw new Error(`Page ${number + 1} could not be placed on the sheet.`)
        const object = lib.api.FPDF_NewFormObjectFromXObject(copy)
        lib.api.FPDFPageObj_Transform(object, ...matrix)
        lib.api.FPDFPage_InsertObject(sheet.handle, object)
        lib.api.FPDF_CloseXObject(copy)

        const text = pageNumber(number, numbers, layout.direction)
        if (!text) continue
        const outside = spine === 'left' ? 'right' : 'left'
        const [x, align] = numbers.position === 'outside' ? [area[outside], outside] as const : [(area.left + area.right) / 2, 'center'] as const
        drawText(sheet, text, arabicFont ?? 'Helvetica', NUMBER_SIZE, x, printableArea(half, spine, layout.margins).bottom, align, turn)
      }
    })
  }
  if (arabicFont) lib.api.FPDFFont_Close(arabicFont)
  return out
}
