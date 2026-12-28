import { area, height, intersect, transformRect, union, width, type Rect } from './geometry'
import { displayMatrix } from '../core/layout'
import type { Color, PdfDocument } from './pdfium'

/** Name given to every block of a web page before it is printed, followed by its number. */
export const BLOCK_PREFIX = 'bp-'

/**
 * Each block has its own outline colour in a second, hidden copy of the PDF. The three channels hold
 * 6 bits of the number each. The spare bits have a fixed pattern, so other colours are not mistaken for one.
 */
export const blockColor = (n: number): string => `rgb(${[n >> 12, n >> 6, n].map((v) => (v & 63) * 4 + 2).join(', ')})`
function blockNumber({ r, g, b, a }: Color): number | null {
  if (a < 250 || [r, g, b].some((v) => v % 4 !== 2)) return null
  return ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2)
}

/** Finds which block of the web page each thing in the PDF came from. */
export class WebPositions {
  private constructor(private readonly pages: Map<string, Rect>[]) {}

  /** `outlines` is the hidden copy, laid out exactly like the real one. */
  static read(outlines: PdfDocument): WebPositions {
    return new WebPositions(Array.from({ length: outlines.pageCount }, (_, i) => outlines.withPage(i, (page) => {
      const found = new Map<string, Rect>()
      const matrix = displayMatrix(page.box, page.rotation)
      for (const object of page.objects()) {
        if (object.kind !== 'path') continue
        const { filled, stroked } = page.drawMode(object)
        const colour = (filled && page.fillOf(object)) || (stroked && page.strokeOf(object)) || null
        const n = colour ? blockNumber(colour) : null
        if (n === null) continue
        const id = `${BLOCK_PREFIX}${n}`
        const rect = transformRect(object.bounds, matrix)
        const known = found.get(id)
        found.set(id, known ? union(known, rect) : rect)
      }
      return found
    })))
  }

  blockAt(page: number, rect: Rect): string | undefined {
    const middle = (rect.top + rect.bottom) / 2
    const boxes = [...(this.pages[page] ?? [])]
    const inside = boxes.filter(([, box]) => {
      const hit = intersect(rect, { left: box.left - 1, right: box.right + 1, bottom: box.bottom - 1, top: box.top + 1 })
      return hit && area(hit) > area(rect) * 0.5
    }).sort((a, b) => area(a[1]) - area(b[1]))
    if (inside.length) return inside[0][0]
    // List bullets and numbers hang in the margin, beside the first line of their text.
    if (width(rect) > 40) return undefined
    const beside = boxes.filter(([, box]) => middle < box.top + 2 && middle > box.top - Math.max(24, height(rect) * 2.5)
      && Math.max(box.left - rect.right, rect.left - box.right) < 45 && Math.max(box.left - rect.right, rect.left - box.right) > -2)
    return beside.sort((a, b) => a[1].top - b[1].top)[0]?.[0]
  }
}
