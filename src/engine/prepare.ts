import { displayMatrix } from '../core/layout'
import { groupText } from '../core/blocks'
import type { BookEdits, BookSettings, Method, PageItem } from '../shared/types'
import { coverage, transformRect, type Matrix, type Rect } from './geometry'
import { cleanPicture, coversPage, recolour, writePicture } from './inkSaver'
import type { PageObject, PdfDocument, PdfPage, Pdfium } from './pdfium'
import { toGray } from './pixels'

/** Matches the printer's own 360 dpi steps, so nothing is resampled twice. */
const PICTURE_DPI = 360
const WHITE = { r: 255, g: 255, b: 255, a: 255 }

export interface PreparedPage { doc: PdfDocument; method: Method }

export function invertMatrix([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det]
}

/** Things on a page that can be clicked in the editor. Text is grouped into paragraphs. */
export function pageItems(page: PdfPage): PageItem[] {
  const matrix = displayMatrix(page.box, page.rotation)
  const objects = page.objects()
    .filter((o) => o.kind !== 'form' && o.kind !== 'unknown')
    .map((o) => ({ id: o.id, kind: o.kind, rect: transformRect(o.bounds, matrix), wholePage: o.kind === 'image' && coversPage(o.bounds, page) }))
  const text = groupText(objects.filter((o) => o.kind === 'text'))
  return [
    ...objects.filter((o) => o.kind !== 'text').map(({ id, ...rest }) => ({ ids: [id], ...rest })),
    ...text.map(({ ids, rect }) => ({ ids, kind: 'text' as const, rect, wholePage: false }))
  ]
}

/** Makes a one-page copy of page `index` with all edits and ink saving applied. */
export function preparePage(
  lib: Pdfium, source: PdfDocument, index: number, edits: BookEdits, settings: Pick<BookSettings, 'blackAndWhite' | 'inkSaver'>
): PreparedPage {
  const ink = settings.blackAndWhite && settings.inkSaver ? edits.pageInk[index] ?? 'auto' : 'off'

  const attempt = (recolourObjects: boolean): { doc: PdfDocument; ok: boolean } => {
    const doc = lib.create()
    doc.importPages(source, [index])
    const ok = doc.withPage(0, (page) => {
      const objects = applyEdits(page, index, edits)
      const crop = edits.crop[index]
      if (crop) {
        const r = transformRect(crop, invertMatrix(displayMatrix(page.box, page.rotation)))
        lib.api.FPDFPage_SetCropBox(page.handle, r.left, r.bottom, r.right, r.top)
      }
      if (!recolourObjects) return true
      const untouched = page.renderAt(72)
      if (objects.some((o) => o.kind === 'form')) {
        page.ungroup()
        page.commit()
        // A group can have effects its contents lose on their own. The image method handles those pages.
        const now = page.renderAt(72)
        let changed = 0
        for (let i = 0; i < now.data.length; i += 4) if (Math.abs(now.data[i + 1] - untouched.data[i + 1]) > 40) changed++
        if (changed > now.width * now.height * 0.001) return false
      }
      const flat = objects.filter((o) => o.kind !== 'form').map((o) => ({ ...o, parent: 0 }))
      return recolour(page, flat, edits.pictures[index] ?? {})
    })
    return { doc, ok }
  }

  if (ink === 'off') return { doc: attempt(false).doc, method: 'original' }
  if (ink === 'auto') {
    const first = attempt(true)
    if (first.ok) return { doc: first.doc, method: 'objects' }
    first.doc.close()
  }
  const plain = attempt(false).doc
  const picture = plain.withPage(0, (page) => {
    const g = toGray(page.renderAt(PICTURE_DPI))
    cleanPicture(g, ink)
    const out = lib.create()
    out.addPage(page.width, page.height, (sheet) => {
      const object = lib.api.FPDFPageObj_NewImageObj(out.handle)
      writePicture(sheet, object, g)
      lib.api.FPDFImageObj_SetMatrix(object, page.width, 0, 0, page.height, 0, 0)
      lib.api.FPDFPage_InsertObject(sheet.handle, object)
    })
    return out
  })
  plain.close()
  return { doc: picture, method: 'picture' }
}

/** Removes and erases what the person chose. Returns the objects that are left, in drawing order. */
function applyEdits(page: PdfPage, index: number, edits: BookEdits): PageObject[] {
  const objects = page.objects()
  const toPage = invertMatrix(displayMatrix(page.box, page.rotation))
  const erased = (edits.erased[index] ?? []).map((r) => transformRect(r, toPage))
  const chosen = new Set(edits.removed[index] ?? [])
  const modes = edits.pictures[index] ?? {}
  const gone = new Set<string>()
  const left: PageObject[] = []

  for (const object of objects) {
    const inside = object.id.includes('/') && gone.has(object.id.slice(0, object.id.lastIndexOf('/')))
    const picture = object.kind === 'image' && (modes[object.id] === 'remove'
      || (edits.removeAllPictures && modes[object.id] === undefined && !coversPage(object.bounds, page)))
    const wiped = object.kind !== 'form' && erased.some((r: Rect) => coverage(object.bounds, r) > 0.95)
    if (inside) gone.add(object.id)
    else if (chosen.has(object.id) || picture || wiped) {
      gone.add(object.id)
      page.remove(object)
    } else left.push(object)
  }
  for (const r of erased) {
    // Covers anything that was only partly inside the erased area, such as part of a scan.
    const patch = page.lib.api.FPDFPageObj_CreateNewRect(r.left, r.bottom, r.right - r.left, r.top - r.bottom)
    page.lib.api.FPDFPageObj_SetFillColor(patch, WHITE.r, WHITE.g, WHITE.b, WHITE.a)
    page.lib.api.FPDFPath_SetDrawMode(patch, 1, false)
    page.lib.api.FPDFPage_InsertObject(page.handle, patch)
  }
  if (gone.size || erased.length) page.commit()
  return left
}
