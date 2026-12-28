/** Places a book page inside half of an A4 sheet. All sizes are PDF points unless the name says mm. */
import type { Binding, Direction } from './imposition'
import type { Matrix, Rect } from '../engine/geometry'
import { height, multiply, width } from '../engine/geometry'

export const mm = (value: number): number => (value * 72) / 25.4
export const A4 = { width: mm(210), height: mm(297) }
/** The sheet as you read it, turned sideways with two pages next to each other. */
export const SPREAD = { width: A4.height, height: A4.width }

export interface Margins { outerMm: number; spineMm: number }
export type Half = 'left' | 'right'
export type Face = 'front' | 'back'

/** How a landscape spread is turned onto portrait paper. `flipped` is the same, upside down. */
export const TO_PORTRAIT: Matrix = [0, 1, -1, 0, A4.width, 0]
export const TO_PORTRAIT_FLIPPED: Matrix = [0, -1, 1, 0, 0, A4.height]

/**
 * Which edge of a half gets bound. A folded sheet is bound along the fold. A cut sheet is bound on
 * the edge where its front page starts: the left in English, the right in Arabic.
 */
export function spineSide(binding: Binding, direction: Direction, face: Face, half: Half): Half {
  if (binding === 'booklet') return half === 'left' ? 'right' : 'left'
  return (face === 'front') === (direction === 'ltr') ? 'left' : 'right'
}

/** Strip kept free under the text for the page number, so the two never overlap. */
export const NUMBER_STRIP = mm(5.5)
export const NUMBER_SIZE = 9

export function printableArea(half: Half, spine: Half, margins: Margins, numbered = false): Rect {
  const x = half === 'left' ? 0 : SPREAD.width / 2
  const outer = mm(margins.outerMm)
  const inner = mm(margins.spineMm)
  return {
    left: x + (spine === 'left' ? inner : outer),
    right: x + SPREAD.width / 2 - (spine === 'right' ? inner : outer),
    bottom: outer + (numbered ? NUMBER_STRIP : 0),
    top: SPREAD.height - outer
  }
}

/** Matrix that scales `content` to fit `area`, centred. `scale` caps the size so all pages match. */
export function fit(content: Rect, area: Rect, scale = Infinity): Matrix {
  const s = Math.min(scale, width(area) / width(content), height(area) / height(content))
  return [
    s, 0, 0, s,
    (area.left + area.right) / 2 - (s * (content.left + content.right)) / 2,
    (area.bottom + area.top) / 2 - (s * (content.bottom + content.top)) / 2
  ]
}

/** Matrix from a page's own coordinates to how it is displayed, for pages stored sideways. */
export function displayMatrix(box: Rect, quarterTurns: number): Matrix {
  const w = width(box)
  const h = height(box)
  const origin: Matrix = [1, 0, 0, 1, -box.left, -box.bottom]
  const turns: Matrix[] = [[1, 0, 0, 1, 0, 0], [0, -1, 1, 0, 0, w], [-1, 0, 0, -1, w, h], [0, 1, -1, 0, h, 0]]
  return multiply(origin, turns[((quarterTurns % 4) + 4) % 4])
}

/**
 * Finds the text area shared by most pages, so white margins can be trimmed without pages
 * changing size from one to the next. Pages that need more room are handled by the caller.
 */
export function commonContent(boxes: Rect[]): Rect | null {
  if (boxes.length === 0) return null
  const pick = (values: number[], share: number): number => {
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(share * (sorted.length - 1))))]
  }
  return {
    left: pick(boxes.map((b) => b.left), 0.1), right: pick(boxes.map((b) => b.right), 0.9),
    bottom: pick(boxes.map((b) => b.bottom), 0.1), top: pick(boxes.map((b) => b.top), 0.9)
  }
}
