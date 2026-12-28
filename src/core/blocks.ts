import { height, union, width, type Rect } from '../engine/geometry'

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
  return joinMarks([...groups.values()])
}

type Block = { ids: string[]; rect: Rect }

/** Numbers and bullets in the margin, such as [1], join the paragraph whose first line they stand beside. */
function joinMarks(blocks: Block[]): Block[] {
  const isMark = (b: Block): boolean => width(b.rect) < 36 && height(b.rect) < 26
  const joined = new Set<Block>()
  for (const mark of blocks.filter(isMark)) {
    const middle = (mark.rect.top + mark.rect.bottom) / 2
    const beside = blocks.filter((b) => {
      const gap = Math.max(b.rect.left - mark.rect.right, mark.rect.left - b.rect.right)
      return b !== mark && !isMark(b) && gap > 0 && gap < 40 && middle < b.rect.top + 3 && middle > b.rect.top - height(mark.rect) * 1.8
    })
    // With text on both sides it is a word in a table or menu, not a mark in the margin.
    if (!beside.length || new Set(beside.map((b) => b.rect.left > mark.rect.right)).size > 1) continue
    const owner = beside.reduce((x, y) => (Math.abs(y.rect.top - mark.rect.top) < Math.abs(x.rect.top - mark.rect.top) ? y : x))
    owner.ids.push(...mark.ids)
    owner.rect = union(owner.rect, mark.rect)
    joined.add(mark)
  }
  return blocks.filter((b) => !joined.has(b))
}

/** Adds underlines to the text they belong to. PDFs store them as separate thin lines. Returns the other shapes. */
export function joinUnderlines<T extends { id: string; rect: Rect }>(blocks: Block[], shapes: T[]): T[] {
  return shapes.filter(({ id, rect }) => {
    if (height(rect) > 4 || width(rect) < 3) return true
    const owner = blocks.find(({ rect: t }) => rect.left > t.left - 4 && rect.right < t.right + 4 && rect.top < t.top && rect.bottom > t.bottom - 4)
    if (!owner) return true
    owner.ids.push(id)
    owner.rect = union(owner.rect, rect)
    return false
  })
}
