import { area, height, intersect, union, width, type Rect } from '../engine/geometry'

/** Things on a page that move together, such as a box and the text inside it. */
export interface Unit { items: number[]; rect: Rect; /** Page numbers and footers stay where they are. */ fixed: boolean }

/** Text that can only be a page number: 12, - 12 -, Page 3 of 9, xiv, ١٢. */
export const isPageNumber = (text: string): boolean =>
  /^[^\p{L}\p{N}]*(page|p\.|صفحة)?\s*([\d٠-٩۰-۹]{1,4}|[ivxlc]{1,6})(\s*(\/|of|من)\s*[\d٠-٩۰-۹]{1,4})?[^\p{L}\p{N}]*$/iu.test(text)

/** Joins items that lie on top of each other. `numbers` tells which items are page numbers. */
export function groupUnits(rects: Rect[], page: Rect, numbers: boolean[] = []): Unit[] {
  const parent = rects.map((_, i) => i)
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const hit = intersect(rects[i], rects[j])
    // Neighbouring lines of text overlap by a hair. That does not make them one thing.
    if (hit && height(hit) > 1.5 && area(hit) > 0.12 * Math.min(area(rects[i]), area(rects[j]))) parent[root(j)] = root(i)
  }
  const groups = new Map<number, Unit>()
  rects.forEach((rect, i) => {
    const unit = groups.get(root(i))
    if (unit) { unit.items.push(i); unit.rect = union(unit.rect, rect) } else groups.set(root(i), { items: [i], rect, fixed: false })
  })
  const units = [...groups.values()].sort((a, b) => b.rect.top - a.rect.top)
  const zone = page.bottom + height(page) * 0.1
  const isLow = (u: Unit): boolean => u.rect.top < zone && height(u.rect) < height(page) * 0.05
  // The last lines of a full page are low as well. A footer stands apart from the text by more than usual.
  const gaps = units.slice(1).map((u, i) => units[i].rect.bottom - u.rect.top).filter((g) => g > 0).sort((a, b) => a - b)
  const usual = gaps[gaps.length >> 1] ?? 0
  let floor = Infinity
  for (const u of units) {
    const apart = floor - u.rect.top
    u.fixed = isLow(u) && (u.items.every((i) => numbers[i]) ? apart > 3 : apart > Math.max(16, usual * 2))
    if (!u.fixed) floor = Math.min(floor, u.rect.bottom)
  }
  return units
}

const sideBySide = (a: Rect, b: Rect): boolean => Math.min(a.right, b.right) - Math.max(a.left, b.left) < Math.min(width(a), width(b)) * 0.05

/**
 * Lines and boxes drawn around the whole page. They stay where they are while the content moves.
 * `drawn` tells which items are shapes. The others are text and pictures.
 */
export function findFrames(rects: Rect[], drawn: boolean[], page: Rect): Set<number> {
  const content = rects.filter((_, i) => !drawn[i])
  if (!content.length) return new Set()
  const extent = content.reduce(union)
  const inside = (r: Rect, box: Rect): boolean => r.left > box.left - 2 && r.right < box.right + 2 && r.top < box.top + 2 && r.bottom > box.bottom - 2
  return new Set(rects.flatMap((rect, i) => {
    if (!drawn[i] || height(rect) < height(page) * 0.5) return []
    const line = width(rect) < 8 && rect.top > extent.top - height(extent) * 0.05 && rect.bottom < extent.bottom + height(extent) * 0.05
    // A tall code block is not a frame: there is text above or below it, and the block moves with that.
    return line || content.every((r) => inside(r, rect)) ? [i] : []
  }))
}

/**
 * New top edge for every unit after some were removed or changed height. Each unit keeps its distance
 * to what is above it. A removed unit gives its place to the next one. Columns move on their own.
 */
export function closeGaps(units: Unit[], change: (unit: number) => { removed: boolean; height: number; above: number }): number[] {
  const tops: number[] = []
  units.forEach((unit, b) => {
    const above = units.map((_, i) => i).filter((a) => a < b && !units[a].fixed
      && units[a].rect.bottom >= unit.rect.top - height(unit.rect) * 0.3 && !sideBySide(units[a].rect, unit.rect))
    // Only what is directly above counts. Anything with another unit in between is already accounted for.
    const direct = above.filter((a) => !above.some((m) => m !== a && units[m].rect.top < units[a].rect.top
      && units[a].rect.bottom >= units[m].rect.top - 1 && !sideBySide(units[a].rect, units[m].rect)))
    let top = unit.rect.top
    if (!unit.fixed && direct.length) {
      // PDF heights grow upwards, so the lowest of these keeps everything clear.
      top = Math.min(...direct.map((a) => (change(a).removed ? tops[a] : tops[a] - change(a).height - (units[a].rect.bottom - unit.rect.top))))
    }
    tops.push(unit.fixed ? unit.rect.top : top - change(b).above)
  })
  return tops
}
