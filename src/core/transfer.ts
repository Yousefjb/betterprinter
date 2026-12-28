import type { BookEdits, BookInfo } from '../shared/types'

/**
 * Carries page edits over to a web book that was laid out again. A page is recognised by its mark, so
 * edits stay with pages that look the same as before. `lost` tells whether some no longer had a place.
 */
export function transferEdits(edits: BookEdits, before: BookInfo, after: BookInfo): { edits: BookEdits; lost: boolean } {
  const old = before.web?.marks ?? []
  const fresh = after.web?.marks ?? []
  const target = new Map<number, number>()
  const taken = new Set<number>()
  old.forEach((mark, i) => {
    const found = fresh.findIndex((m, j) => m === mark && !taken.has(j))
    if (found >= 0) { target.set(i, found); taken.add(found) }
  })
  let lost = false
  const move = <T>(all: Record<number, T>): Record<number, T> => {
    const next: Record<number, T> = {}
    for (const [page, value] of Object.entries(all)) {
      const to = target.get(Number(page))
      if (to === undefined) lost = true
      else next[to] = value
    }
    return next
  }

  const natural = Array.from({ length: after.pageCount }, (_, i) => i)
  const untouched = edits.order.length === before.pageCount && edits.order.every((p, i) => p === i)
  const deleted = old.map((_, i) => i).filter((i) => !edits.order.includes(i))
  if (deleted.some((i) => !target.has(i))) lost = true
  const gone = new Set(deleted.map((i) => target.get(i)))
  const order = untouched ? natural : natural.filter((p) => !gone.has(p))

  const crops = Object.values(edits.crop)
  const sameCrop = crops.length === before.pageCount && crops.every((c) => JSON.stringify(c) === JSON.stringify(crops[0]))
  return {
    edits: {
      ...edits, order: order.length ? order : natural,
      removed: move(edits.removed), erased: move(edits.erased), pictures: move(edits.pictures), pageInk: move(edits.pageInk), formats: move(edits.formats),
      crop: sameCrop ? Object.fromEntries(natural.map((p) => [p, crops[0]])) : move(edits.crop)
    },
    lost
  }
}
