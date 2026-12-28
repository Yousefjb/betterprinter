/** PDF matrix [a b c d e f]: x' = ax + cy + e, y' = bx + dy + f. */
export type Matrix = [number, number, number, number, number, number]

/** A rectangle in PDF points. The origin is the bottom-left corner of the page. */
export interface Rect {
  left: number
  bottom: number
  right: number
  top: number
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** Applies `first`, then `second`. */
export function multiply(first: Matrix, second: Matrix): Matrix {
  const [a, b, c, d, e, f] = first
  const [A, B, C, D, E, F] = second
  return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F]
}

export function transformRect(rect: Rect, [a, b, c, d, e, f]: Matrix): Rect {
  const corners = [
    [rect.left, rect.bottom], [rect.right, rect.bottom], [rect.left, rect.top], [rect.right, rect.top]
  ].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f])
  const xs = corners.map((p) => p[0])
  const ys = corners.map((p) => p[1])
  return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) }
}

export const width = (r: Rect): number => Math.max(0, r.right - r.left)
export const height = (r: Rect): number => Math.max(0, r.top - r.bottom)
export const area = (r: Rect): number => width(r) * height(r)

export function intersect(a: Rect, b: Rect): Rect | null {
  const r = {
    left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom), top: Math.min(a.top, b.top)
  }
  return r.right > r.left && r.top > r.bottom ? r : null
}

export function union(a: Rect, b: Rect): Rect {
  return {
    left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom), top: Math.max(a.top, b.top)
  }
}

/** Share of `inner` that lies inside `outer`, from 0 to 1. Works for lines, which have no area. */
export function coverage(inner: Rect, outer: Rect): number {
  const pad = (r: Rect): Rect => ({
    left: r.left - 0.05, right: r.right + 0.05, bottom: r.bottom - 0.05, top: r.top + 0.05
  })
  const p = pad(inner)
  const hit = intersect(p, pad(outer))
  return hit ? area(hit) / area(p) : 0
}
