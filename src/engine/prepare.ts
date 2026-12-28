import { groupText, joinUnderlines } from '../core/blocks'
import { isPlain } from '../core/format'
import { displayMatrix } from '../core/layout'
import type { BookEdits, BookSettings, Method, PageItem } from '../shared/types'
import { coverage, transformRect, union, type Matrix, type Rect } from './geometry'
import { cleanPicture, coversPage, recolour, writePicture } from './inkSaver'
import { PageText } from './pageText'
import type { PageObject, PdfDocument, PdfPage, Pdfium } from './pdfium'
import { toGray } from './pixels'
import { arrange, redraw, type Arrangement } from './relayout'

/** Matches the printer's own 360 dpi steps, so nothing is resampled twice. */
const PICTURE_DPI = 360
const WHITE = { r: 255, g: 255, b: 255, a: 255 }
const FILL_AND_STROKE = 2
/** Outline that turns normal letters into bold ones, as a share of the text size. */
const BOLD_STROKE = 0.018

export interface PreparedPage {
  /** One page, or more when enlarged text no longer fits on one. */
  doc: PdfDocument
  method: Method
  /** Everything on the page, where it is now, followed by what was removed. */
  items: PageItem[]
}

export function invertMatrix([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det]
}

interface Found { items: PageItem[]; handles: Set<number>[]; text: PageText }

/** Tells which block of a web page something at this place belongs to. */
export type BlockFinder = (rect: Rect) => string | undefined

/**
 * Things on a page that can be clicked in the editor. Text is grouped into paragraphs. For a book made
 * from the web, `blockOf` groups by the page's own blocks instead of guessing.
 */
export function findItems(page: PdfPage, all = page.objects(), blockOf?: BlockFinder): Found {
  const matrix = displayMatrix(page.box, page.rotation)
  const text = new PageText(page)
  const handleOf = new Map(all.map((o) => [o.id, o.handle]))
  const objects = all
    .filter((o) => o.kind !== 'form' && o.kind !== 'unknown')
    .map((o) => ({ id: o.id, kind: o.kind, rect: transformRect(o.bounds, matrix), wholePage: o.kind === 'image' && coversPage(o.bounds, page) }))
  if (blockOf) {
    const view = { left: 0, bottom: 0, right: page.width, top: page.height }
    const groups = new Map<string, PageItem>()
    for (const { id, kind, rect } of objects) {
      const block = coverage(view, rect) > 0.85 ? undefined : blockOf(rect)
      const group = block && groups.get(block)
      if (!group) { groups.set(block ?? `loose ${id}`, { ids: [id], kind, rect, block, wholePage: false, text: '', part: 0, removed: false }); continue }
      group.ids.push(id)
      group.rect = union(group.rect, rect)
      if (kind === 'text' || (kind === 'image' && group.kind !== 'text')) group.kind = kind
    }
    const items = [...groups.values()]
    const handles = items.map((i) => new Set(i.ids.map((id) => handleOf.get(id) as number)))
    items.forEach((item, i) => { if (item.kind === 'text') item.text = text.snippet(handles[i]) })
    return { items, handles, text }
  }
  const blocks = groupText(objects.filter((o) => o.kind === 'text'))
  const others = [...objects.filter((o) => o.kind !== 'text' && o.kind !== 'path'), ...joinUnderlines(blocks, objects.filter((o) => o.kind === 'path'))]
  const items: PageItem[] = [
    ...others.map(({ id, ...rest }) => ({ ids: [id], text: '', part: 0, removed: false, ...rest })),
    ...blocks.map(({ ids, rect }) => ({ ids, kind: 'text' as const, rect, wholePage: false, text: '', part: 0, removed: false }))
  ]
  const handles = items.map((i) => new Set(i.ids.map((id) => handleOf.get(id) as number)))
  items.forEach((item, i) => { if (item.kind === 'text') item.text = text.snippet(handles[i]) })
  return { items, handles, text }
}

/** Makes a copy of page `index` with all edits and ink saving applied. */
export async function preparePage(
  lib: Pdfium, source: PdfDocument, index: number, edits: BookEdits, settings: Pick<BookSettings, 'blackAndWhite' | 'inkSaver'>,
  blockOf?: BlockFinder
): Promise<PreparedPage> {
  const ink = settings.blackAndWhite && settings.inkSaver ? edits.pageInk[index] ?? 'auto' : 'off'
  const formats = edits.formats[index] ?? {}
  let items: PageItem[] = []
  let arrangement: Arrangement | null = null

  const attempt = (recolourObjects: boolean): { doc: PdfDocument; ok: boolean } => {
    const doc = lib.create()
    doc.importPages(source, [index])
    const ok = doc.withPage(0, (page) => {
      const all = page.objects()
      const found = findItems(page, all, blockOf)
      const { left: objects, gone } = applyEdits(page, all, index, edits)
      const removed = found.items.map((i) => i.ids.every((id) => gone.has(id)))
      const looks = found.items.map((i) => formats[i.ids[0]] ?? null)
      items = found.items.map((item, i) => ({ ...item, removed: removed[i] }))
      const view = { left: 0, bottom: 0, right: page.width, top: page.height }
      const changes = looks.some((f) => f && !isPlain(f)) || (edits.closeGaps && removed.some(Boolean))
      arrangement = changes ? arrange({ page: view, ...found, formats: looks, removed }) : null

      const bold = new Set(found.items.flatMap((i, n) => (looks[n]?.bold ? i.ids : [])))
      if (bold.size) {
        page.ungroup()
        for (const o of objects) if (bold.has(o.id) && o.kind === 'text') embolden(page, o)
        page.commit()
      }
      if (!recolourObjects) return true
      const untouched = page.renderAt(72)
      if (!bold.size && objects.some((o) => o.kind === 'form')) {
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

  let { doc, ok } = attempt(ink === 'auto')
  let method: Method = ink === 'auto' ? 'objects' : 'original'
  if (ink === 'invert' || !ok) {
    if (!ok) { doc.close(); doc = attempt(false).doc }
    const plain = doc
    method = 'picture'
    doc = plain.withPage(0, (page) => {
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
  }

  if (arrangement) {
    const plan = arrangement as Arrangement
    const laid = await redraw(lib, doc, plan, method === 'picture')
    doc.close()
    doc = laid
    items = [...plan.items, ...items.filter((i) => i.removed)]
  }
  const crop = edits.crop[index]
  if (crop) {
    for (let n = 0; n < doc.pageCount; n++) doc.withPage(n, (page) => {
      const r = transformRect(crop, invertMatrix(displayMatrix(page.box, page.rotation)))
      lib.api.FPDFPage_SetCropBox(page.handle, r.left, r.bottom, r.right, r.top)
    })
  }
  return { doc, method, items }
}

function embolden(page: PdfPage, object: PageObject): void {
  const { api } = page.lib
  const size = page.lib.scratch(4, (p) => (api.FPDFTextObj_GetFontSize(object.handle, p) ? page.lib.floats(p, 1)[0] : 12))
  page.setStroke(object, page.fillOf(object) ?? { r: 0, g: 0, b: 0, a: 255 })
  api.FPDFPageObj_SetStrokeWidth(object.handle, size * BOLD_STROKE)
  api.FPDFTextObj_SetTextRenderMode(object.handle, FILL_AND_STROKE)
}

/** Removes and erases what the person chose. */
function applyEdits(page: PdfPage, objects: PageObject[], index: number, edits: BookEdits): { left: PageObject[]; gone: Set<string> } {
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
  return { left, gone }
}
