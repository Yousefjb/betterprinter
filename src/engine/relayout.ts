import {
  PDFDocument, clip, concatTransformationMatrix, drawObject, endPath, popGraphicsState, pushGraphicsState, rectangle,
  type PDFEmbeddedPage, type PDFName, type PDFOperator
} from '@cantoo/pdf-lib'
import { isPlain, PLAIN, type BlockFormat } from '../core/format'
import { closeGaps, findFrames, groupUnits, isPageNumber } from '../core/gaps'
import { displayMatrix } from '../core/layout'
import { flowBlock, type Row, type Slice } from '../core/textFlow'
import type { PageItem } from '../shared/types'
import { area, coverage, height, transformRect, union, width, type Matrix, type Rect } from './geometry'
import type { PageText } from './pageText'
import type { PdfDocument, Pdfium } from './pdfium'

export interface LayoutRequest {
  page: Rect
  items: PageItem[]
  /** Handles of the objects each item is made of. */
  handles: Set<number>[]
  removed: boolean[]
  formats: (BlockFormat | null)[]
  text: PageText
}

/** A shape around other things, drawn at a new place and height. Its corners and edges keep their size. */
export interface Box { from: Rect; to: Rect }
export interface Part { slices: Slice[]; boxes: Box[] }
export interface Arrangement {
  /** What to draw on each page. More than one when enlarged text no longer fits. */
  parts: Part[]
  /** Page backgrounds and frames, drawn first on every page where they always were. */
  fixed: Rect[]
  /** Where each item ended up. */
  items: PageItem[]
}

interface Piece { top: number; bottom: number; slices: Slice[]; boxes: Box[]; items: number[]; fixed: boolean }
interface Laid { gone: boolean; height: number; above: number; /** Draws the unit with its top edge at `top`. */ draw: (top: number, spills: boolean) => Piece[] }
type Unit = ReturnType<typeof groupUnits>[number]
type Column = { left: number; right: number }

const shiftRect = (r: Rect, dy: number): Rect => ({ ...r, top: r.top + dy, bottom: r.bottom + dy })
const shift = (slice: Slice, dy: number): Slice => ({ from: slice.from, matrix: [...slice.matrix.slice(0, 5), slice.matrix[5] + dy] as unknown as Matrix })
const shiftPiece = (p: Piece, dy: number): Piece => ({
  ...p, top: p.top + dy, bottom: p.bottom + dy, slices: p.slices.map((s) => shift(s, dy)), boxes: p.boxes.map((b) => ({ from: b.from, to: shiftRect(b.to, dy) }))
})

/** Decides where everything on a page goes after items were removed or reformatted. */
export function arrange({ page, items, handles, removed, formats, text }: LayoutRequest): Arrangement | null {
  // A scan is one picture, so there is nothing to move.
  if (items.some((i) => i.wholePage)) return null
  const rects = items.map((i) => i.rect)
  const drawn = items.map((i) => i.kind !== 'text' && i.kind !== 'image')
  const still = findFrames(rects, drawn, page)
  rects.forEach((r, i) => { if (coverage(page, r) > 0.85) still.add(i) })
  const movable = items.map((_, i) => i).filter((i) => !still.has(i))
  if (!movable.length) return null
  const changed = (i: number): boolean => removed[i] || Boolean(formats[i] && !isPlain(formats[i] as BlockFormat))

  const whole = (rect: Rect): Rect => ({ left: rect.left - 1, right: rect.right + 1, bottom: rect.bottom - 1, top: rect.top + 1 })

  const layUnit = (unit: Unit, columnOf: (rect: Rect) => Column): Laid => {
    const { rect } = unit
    if (unit.items.every((i) => removed[i])) return { gone: true, height: height(rect), above: 0, draw: () => [] }
    const piece = (top: number, bottom: number, slices: Slice[], boxes: Box[] = []): Piece => ({ top, bottom, slices, boxes, items: unit.items, fixed: unit.fixed })
    const main = unit.items.filter((i) => !drawn[i])
    const format = unit.items.map((i) => formats[i]).find((f) => f && !isPlain(f)) ?? null

    // A box with things in it: arrange the inside, then give the box the height that needs.
    const box = unit.items.find((i) => drawn[i] && !removed[i] && height(rects[i]) > 8
      && unit.items.every((o) => o === i || coverage(rects[o], whole(rects[i])) > 0.95))
    const inner = unit.items.filter((i) => i !== box)
    if (box !== undefined && inner.some(changed) && inner.some((i) => !removed[i] && !drawn[i])) {
      const outer = rects[box]
      const inside = lay(inner, outer, false, (r) => ({ left: r.left, right: Math.max(r.right, outer.right - Math.max(2, r.left - outer.left)) }))
      const before = Math.min(...inside.units.map((u) => u.rect.bottom))
      const after = Math.min(...inside.units.flatMap((_, u) => (inside.laid[u].gone ? [] : [inside.tops[u] - inside.laid[u].height])))
      const tall = Math.max(8, height(outer) - (after - before))
      return {
        gone: false, height: tall, above: formats[box]?.above ?? 0,
        draw: (top) => [
          { ...piece(top, top - tall, [], [{ from: outer, to: { ...outer, top, bottom: top - tall } }]), items: [box] },
          ...inside.units.flatMap((_, u) => inside.laid[u].draw(inside.tops[u], false)).map((p) => shiftPiece(p, top - outer.top))
        ]
      }
    }

    const single = unit.items.length === 1 && items[main[0]]?.kind === 'text' ? main[0] : null
    const flow = (look: BlockFormat): Row[] | null => {
      const block = single === null ? null : text.block(handles[single])
      if (!block) return null
      const letters = block.lines.map((l) => l.rect).reduce(union)
      const offset = rect.top - letters.top
      // The item's box and its letters can differ by a hair, so measure from the box.
      return flowBlock(block.lines, columnOf(rect), block.rtl, block.mono, look, Math.max(0, letters.bottom - rect.bottom)).map((r) => ({
        top: r.top + offset, bottom: r.bottom + offset, slices: r.slices.map((s) => shift(s, -offset))
      }))
    }
    const rowsToPieces = (rows: Row[]) => (top: number): Piece[] => rows.map((r) => piece(top - r.top, top - r.bottom, r.slices.map((s) => shift(s, top))))
    if (format) {
      const rows = flow(format) ?? rigid(rect, format, columnOf(rect))
      return { gone: false, height: rows[rows.length - 1].bottom, above: format.above, draw: rowsToPieces(rows) }
    }
    const asIs: Row[] = [{ top: 0, bottom: height(rect), slices: [{ from: whole(rect), matrix: [1, 0, 0, 1, 0, -rect.top] }] }]
    // Only text that no longer fits on the page has to be taken apart into lines.
    return { gone: false, height: height(rect), above: 0, draw: (top, spills) => rowsToPieces((spills && flow(PLAIN)) || asIs)(top) }
  }

  const lay = (list: number[], bounds: Rect, footers: boolean, column?: (rect: Rect) => Column): { units: Unit[]; laid: Laid[]; tops: number[] } => {
    const units = groupUnits(list.map((i) => rects[i]), bounds, list.map((i) => isPageNumber(items[i].text)))
      .map((u) => ({ ...u, fixed: u.fixed && footers, items: u.items.map((n) => list[n]) }))
    const body = units.filter((u) => !u.fixed)
    const columnOf = column ?? ((rect: Rect): Column => {
      const same = body.filter((u) => Math.abs(u.rect.left - rect.left) < 30 && width(u.rect) >= width(rect) * 0.9)
      const found = (same.length > 1 || same.some((u) => width(u.rect) > width(page) * 0.4) ? same : body).map((u) => u.rect).reduce(union)
      return { left: Math.min(found.left, rect.left), right: Math.max(found.right, rect.right) }
    })
    const laid = units.map((u) => layUnit(u, columnOf))
    return { units, laid, tops: closeGaps(units, (u) => ({ removed: laid[u].gone, height: laid[u].height, above: laid[u].above })) }
  }

  const { units, laid, tops } = lay(movable, page, true)
  const body = units.filter((u) => !u.fixed)
  if (!body.length) return null
  const contentTop = Math.max(...body.map((u) => u.rect.top))
  const lowest = Math.min(...body.map((u) => u.rect.bottom))
  const floor = Math.max(Math.min(lowest, page.bottom + (page.top - contentTop)), ...units.filter((u) => u.fixed).map((u) => u.rect.top + 6))
  let rest = units.flatMap((unit, u) => laid[u].draw(tops[u], !unit.fixed && tops[u] - laid[u].height < floor - 1))

  const parts: Piece[][] = []
  do {
    // Something taller than a page still has to go somewhere, so the first piece always stays.
    const highest = Math.max(...rest.map((p) => p.top))
    const stays = (p: Piece): boolean => p.bottom >= floor - 1 || p.fixed || p.top === highest
    parts.push(rest.filter(stays))
    const over = rest.filter((p) => !stays(p))
    const up = contentTop - Math.max(...over.map((p) => p.top))
    rest = over.map((p) => shiftPiece(p, up))
  } while (rest.length && parts.length < 20)

  const placed = parts.flatMap((part, n) => movable.filter((i) => !removed[i]).flatMap((i): PageItem[] => {
    const own = part.filter((p) => p.items.includes(i))
    if (!own.length) return []
    const [first] = own
    // Moved in one piece: the item moves by the same amount. Taken apart: it is as large as its pieces.
    const rect = first.boxes.length ? first.boxes[0].to
      : own.length === 1 && first.slices.length === 1 && coverage(rects[i], first.slices[0].from) > 0.98 ? transformRect(rects[i], first.slices[0].matrix)
      : own.flatMap((p) => p.slices.map((s) => transformRect(s.from, s.matrix))).reduce(union)
    return [{ ...items[i], part: n, rect }]
  }))
  const kept = [...still].filter((i) => !removed[i])
  return {
    parts: parts.map((part) => ({ slices: part.flatMap((p) => p.slices), boxes: part.flatMap((p) => p.boxes) })),
    fixed: kept.map((i) => rects[i]),
    items: [...kept.map((i) => items[i]), ...placed]
  }
}

/** Scales something that cannot be wrapped, such as a picture. */
function rigid(rect: Rect, format: BlockFormat, column: Column): Row[] {
  const scale = Math.min(format.size, Math.max(1, (column.right - column.left) / width(rect)))
  const w = width(rect) * scale
  const x = format.align === 'center' ? (column.left + column.right - w) / 2
    : format.align === 'end' ? column.right - w : Math.max(column.left, Math.min(rect.left, column.right - w))
  const from = { left: rect.left - 1, right: rect.right + 1, bottom: rect.bottom - 1, top: rect.top + 1 }
  return [{ top: 0, bottom: height(rect) * scale, slices: [{ from, matrix: [scale, 0, 0, scale, x - rect.left * scale, -rect.top * scale] }] }]
}

/** Cuts a box into a top, a middle and a bottom, and stretches only the middle. */
function stretch({ from, to }: Box, hollow: boolean): Slice[] {
  const pad = 1.5
  const edge = Math.min(12, height(from) / 3, height(to) / 3)
  const strips: [Rect, number, number][] = [
    [{ ...from, top: from.top + pad, bottom: from.top - edge }, 1, to.top - from.top],
    [{ ...from, top: from.bottom + edge, bottom: from.bottom - pad }, 1, to.bottom - from.bottom]
  ]
  const factor = (height(to) - 2 * edge) / Math.max(0.1, height(from) - 2 * edge)
  strips.push([{ ...from, top: from.top - edge, bottom: from.bottom + edge }, factor, to.top - edge - (from.top - edge) * factor])
  return strips.flatMap(([rect, scale, dy], n) => {
    const slice = (left: number, right: number, r = rect): Slice => ({ from: { ...r, left, right }, matrix: [1, 0, 0, scale, 0, dy] })
    if (!hollow) return [slice(rect.left - pad, rect.right + pad)]
    // On a page that is one picture the inside of the box holds its old text, so only the outline is used.
    const line = 2.5
    const sides = [slice(rect.left - pad, rect.left + line), slice(rect.right - line, rect.right + pad)]
    if (n === 0) return [...sides, slice(rect.left, rect.right, { ...rect, bottom: from.top - line })]
    if (n === 1) return [...sides, slice(rect.left, rect.right, { ...rect, top: from.bottom + line })]
    return sides
  })
}

/** A copy of page 0 of `doc` that is upright and starts at (0, 0), holding only the shapes `keep` accepts. */
function upright(lib: Pdfium, doc: PdfDocument, keep: ((rect: Rect, isShape: boolean) => boolean) | null): Uint8Array {
  let source = doc
  if (keep) {
    source = lib.open(doc.save())
    source.withPage(0, (page) => {
      const matrix = displayMatrix(page.box, page.rotation)
      for (const object of page.objects()) {
        const isShape = object.kind !== 'text' && object.kind !== 'form'
        if (!object.parent && !keep(transformRect(object.bounds, matrix), isShape)) page.remove(object)
      }
      page.commit()
    })
  }
  const out = lib.create()
  const size = source.withPage(0, (p) => ({ width: p.width, height: p.height }))
  out.addPage(size.width, size.height, (page) => {
    const copy = lib.api.FPDF_NewXObjectFromPage(out.handle, source.handle, 0)
    lib.api.FPDFPage_InsertObject(page.handle, lib.api.FPDF_NewFormObjectFromXObject(copy))
    lib.api.FPDF_CloseXObject(copy)
  })
  const bytes = out.save()
  out.close()
  if (source !== doc) source.close()
  return bytes
}

/**
 * Draws the arranged pages. Pieces of the original page are placed as they are, so no letter is ever
 * changed. `asPicture` says the page is one picture, which cannot be separated into layers.
 */
export async function redraw(lib: Pdfium, prepared: PdfDocument, { parts, fixed }: Arrangement, asPicture: boolean): Promise<PdfDocument> {
  const same = (a: Rect, b: Rect): boolean => (['left', 'right', 'top', 'bottom'] as const).every((k) => Math.abs(a[k] - b[k]) < 1.2)
  const boxes = parts.flatMap((p) => p.boxes.map((b) => b.from))
  const isFixed = (r: Rect, shape: boolean): boolean => shape && fixed.some((f) => same(f, r))
  const isBox = (r: Rect, shape: boolean): boolean => shape && !isFixed(r, shape) && boxes.some((b) => same(b, r))

  const out = await PDFDocument.create()
  const layer = async (keep: Parameters<typeof upright>[2]): Promise<PDFEmbeddedPage> => (await out.embedPdf(upright(lib, prepared, keep), [0]))[0]
  const separate = !asPicture && (fixed.length > 0 || boxes.length > 0)
  const content = await layer(separate ? (r, shape) => !isFixed(r, shape) && !isBox(r, shape) : null)
  const back = separate && fixed.length ? await layer(isFixed) : null
  const panels = separate && boxes.length ? await layer(isBox) : null

  for (const part of parts) {
    const page = out.addPage([content.width, content.height])
    const operators: PDFOperator[] = []
    const name = (from: PDFEmbeddedPage): PDFName => page.node.newXObject('Layer', from.ref)
    const cut = (from: PDFName, slices: Slice[]): void => {
      for (const { from: r, matrix } of slices) {
        if (area(r) <= 0) continue
        operators.push(pushGraphicsState(), concatTransformationMatrix(...matrix),
          rectangle(r.left, r.bottom, width(r), height(r)), clip(), endPath(), drawObject(from), popGraphicsState())
      }
    }
    const main = name(content)
    if (back) operators.push(pushGraphicsState(), drawObject(name(back)), popGraphicsState())
    else for (const rect of fixed) cut(main, stretch({ from: rect, to: rect }, true))
    if (part.boxes.length) cut(panels ? name(panels) : main, part.boxes.flatMap((b) => stretch(b, !panels)))
    cut(main, part.slices)
    page.pushOperators(...operators)
  }
  return lib.open(await out.save())
}
