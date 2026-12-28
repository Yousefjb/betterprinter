import { A4, type Face } from '../core/layout'
import type { PdfDocument, PdfPage, Pdfium } from './pdfium'
import { drawText } from './text'

const TEST_SHEETS = 2

/** Two sheets with a big arrow and number. What the backs look like shows how the printer handles paper. */
export function testSheets(lib: Pdfium, face: Face): PdfDocument {
  const doc = lib.create()
  for (let n = 1; n <= TEST_SHEETS; n++) {
    doc.addPage(A4.width, A4.height, (page) => {
      const middle = A4.width / 2
      if (face === 'front') arrow(page, middle, 470)
      else hollowArrow(page, middle, 470)
      drawText(page, `${face === 'front' ? 'FRONT' : 'BACK'} ${n}`, 'Helvetica-Bold', 60, middle, 340, 'center')
      drawText(page, face === 'front' ? 'BetterPrinter test sheet' : 'Compare this side with the front', 'Helvetica-Bold', 14, middle, 300, 'center')
    })
  }
  return doc
}

function outline(page: PdfPage, x: number, y: number): number {
  const { api } = page.lib
  const path = api.FPDFPageObj_CreateNewPath(x, y + 190)
  for (const [dx, dy] of [[90, 90], [35, 90], [35, 0], [-35, 0], [-35, 90], [-90, 90]]) api.FPDFPath_LineTo(path, x + dx, y + dy)
  api.FPDFPath_Close(path)
  return path
}

function arrow(page: PdfPage, x: number, y: number): void {
  const path = outline(page, x, y)
  page.lib.api.FPDFPageObj_SetFillColor(path, 70, 70, 70, 255)
  page.lib.api.FPDFPath_SetDrawMode(path, 1, false)
  page.lib.api.FPDFPage_InsertObject(page.handle, path)
}

function hollowArrow(page: PdfPage, x: number, y: number): void {
  const path = outline(page, x, y)
  page.lib.api.FPDFPageObj_SetStrokeColor(path, 0, 0, 0, 255)
  page.lib.api.FPDFPageObj_SetStrokeWidth(path, 4)
  page.lib.api.FPDFPath_SetDrawMode(path, 0, true)
  page.lib.api.FPDFPage_InsertObject(page.handle, path)
}
