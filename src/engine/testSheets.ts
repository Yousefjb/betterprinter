import { A4, mm, type Face } from '../core/layout'
import type { PdfDocument, PdfPage, Pdfium } from './pdfium'
import { drawText } from './text'

const MARKS = { front: ['A', 'B'], back: ['1', '2'] }
/** Printers cannot reach the very edge of the paper. */
const EDGE = mm(8)
const STRIP = mm(16)
const MIDDLE = A4.width / 2

/**
 * Two sheets with a big letter on the front and a big number on the back. What meets what shows how the printer
 * handles paper. The strip marks the edge that goes in first the second time. It is the same edge that `TO_PORTRAIT`
 * puts the right-hand page of a book's front at.
 */
export function testSheets(lib: Pdfium, face: Face): PdfDocument {
  const doc = lib.create()
  for (const mark of MARKS[face]) {
    doc.addPage(A4.width, A4.height, (page) => {
      if (face === 'front') {
        const top = A4.height - EDGE
        strip(page, top)
        drawText(page, 'This edge goes back in first', 'Helvetica-Bold', 22, MIDDLE, top - STRIP / 2 - 8, 'center', undefined, 255)
      }
      drawText(page, mark, 'Helvetica-Bold', 420, MIDDLE, 290, 'center')
      drawText(page, face === 'front' ? 'BetterPrinter test, first side' : 'BetterPrinter test, second side', 'Helvetica', 16, MIDDLE, 190, 'center')
    })
  }
  return doc
}

function strip(page: PdfPage, top: number): void {
  const { api } = page.lib
  const path = api.FPDFPageObj_CreateNewRect(EDGE, top - STRIP, A4.width - 2 * EDGE, STRIP)
  api.FPDFPageObj_SetFillColor(path, 0, 0, 0, 255)
  api.FPDFPath_SetDrawMode(path, 1, false)
  api.FPDFPage_InsertObject(page.handle, path)
}
