import { existsSync, readFileSync } from 'node:fs'
import type { Matrix } from './geometry'
import type { PdfDocument, PdfPage } from './pdfium'

const TRUETYPE = 2
/** Fonts with Arabic digits that come with each system. */
const ARABIC_FONTS = [
  '/System/Library/Fonts/Supplemental/Arial.ttf', '/Library/Fonts/Arial.ttf',
  'C:\\Windows\\Fonts\\arial.ttf', 'C:\\Windows\\Fonts\\tahoma.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf', '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'
]
let arabicFont: Uint8Array | null | undefined

/** A font that can write Arabic digits, or null when this computer has none that we know. */
export function loadArabicFont(doc: PdfDocument): number | null {
  if (arabicFont === undefined) {
    const file = ARABIC_FONTS.find((f) => existsSync(f))
    arabicFont = file ? new Uint8Array(readFileSync(file)) : null
  }
  const bytes = arabicFont
  if (!bytes) return null
  return doc.lib.scratch(bytes.length, (p) => {
    doc.lib.heap.set(bytes, p)
    return doc.lib.api.FPDFText_LoadFont(doc.handle, p, bytes.length, TRUETYPE, true) || null
  })
}

/** Writes one line of text at (x, y), then applies `turn`. `font` is a loaded font or the name of a standard one. `grey` is 0 for black. */
export function drawText(
  page: PdfPage, text: string, font: number | string, size: number, x: number, y: number, align: 'left' | 'center' | 'right', turn?: Matrix, grey = 0
): void {
  const { api } = page.lib
  const object = typeof font === 'string'
    ? api.FPDFPageObj_NewTextObj(page.doc.handle, font, size) : api.FPDFPageObj_CreateTextObj(page.doc.handle, font, size)
  page.lib.scratch((text.length + 1) * 2, (p) => {
    new Uint16Array(page.lib.heap.buffer, p, text.length).set([...text].map((c) => c.charCodeAt(0)))
    api.FPDFText_SetText(object, p)
  })
  const [left, right] = page.lib.scratch(16, (p) => {
    api.FPDFPageObj_GetBounds(object, p, p + 4, p + 8, p + 12)
    const [l, , r] = page.lib.floats(p, 4)
    return [l, r]
  })
  const shift = align === 'left' ? left : align === 'right' ? right : (left + right) / 2
  api.FPDFPageObj_Transform(object, 1, 0, 0, 1, x - shift, y)
  if (turn) api.FPDFPageObj_Transform(object, ...turn)
  if (grey) api.FPDFPageObj_SetFillColor(object, grey, grey, grey, 255)
  api.FPDFPage_InsertObject(page.handle, object)
}
