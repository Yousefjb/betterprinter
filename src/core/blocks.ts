import { height, union, type Rect } from '../engine/geometry'

/**
 * Joins text runs that belong together into paragraphs, so one click selects a whole block.
 * PDFs store text as loose words or letters with no record of paragraphs.
 */
export function groupText(runs: { id: string; rect: Rect }[]): { ids: string[]; rect: Rect }[] {
  const sorted = runs.filter((r) => height(r.rect) > 0).sort((a, b) => b.rect.top - a.rect.top)
  const parent = sorted.map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] }
    return i
  }
  const tallest = sorted.reduce((m, r) => Math.max(m, height(r.rect)), 0)
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i].rect
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j].rect
      // Sorted from the top, so nothing further down can be close enough.
      if (a.bottom - b.top > tallest) break
      const small = Math.min(height(a), height(b))
      const large = Math.max(height(a), height(b))
      // Punctuation is much shorter than letters, so only clearly larger text (headings) is kept apart.
      if (large > small * 2.6 && large > 16) continue
      const gapX = Math.max(a.left, b.left) - Math.min(a.right, b.right)
      const gapY = Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top)
      if (gapX < large * 0.9 && gapY < large * 1.35) parent[root(j)] = root(i)
    }
  }
  const groups = new Map<number, { ids: string[]; rect: Rect }>()
  sorted.forEach((run, i) => {
    const key = root(i)
    const group = groups.get(key)
    if (group) { group.ids.push(run.id); group.rect = union(group.rect, run.rect) }
    else groups.set(key, { ids: [run.id], rect: run.rect })
  })
  return [...groups.values()]
}
