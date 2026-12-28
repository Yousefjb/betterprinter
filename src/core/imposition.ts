/** Decides which book pages go on which side of which sheet. Pages count from 0; `null` is a blank. */

export type Binding = 'booklet' | 'cut-stack'
export type Direction = 'ltr' | 'rtl'
export type BlankPlacement = 'end' | 'middle' | 'before-last'

export interface Side { left: number | null; right: number | null }
export interface Sheet { /** From 0, in printing order. */ index: number; /** Folded group, from 0. */ group: number; front: Side; back: Side }

export interface ImpositionOptions {
  binding: Binding
  direction: Direction
  blanks: BlankPlacement
  /** Sheets folded together. "auto" keeps short books as one stack and splits long ones. */
  sheetsPerGroup: number | 'auto'
}

/** Above this, one folded stack gets too thick, so "auto" splits the book. */
export const MAX_SINGLE_STACK = 10
export const AUTO_GROUP_SHEETS = 5

export function groupSizes(sheets: number, perGroup: number | 'auto'): number[] {
  if (sheets === 0) return []
  const size = perGroup === 'auto' ? (sheets <= MAX_SINGLE_STACK ? sheets : AUTO_GROUP_SHEETS) : Math.max(1, Math.floor(perGroup))
  const groups = Math.ceil(sheets / size)
  const base = Math.floor(sheets / groups)
  const extra = sheets % groups
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0))
}

/** Adds blanks so the page count fills whole sheets. `lastGroupPages` is the size of the group that takes them. */
function pad(pageCount: number, total: number, placement: BlankPlacement, lastGroupPages: number): (number | null)[] {
  const pages: (number | null)[] = Array.from({ length: pageCount }, (_, i) => i)
  const missing = total - pageCount
  const at =
    placement === 'before-last' ? pageCount - 1
    : placement === 'middle' ? total - lastGroupPages + Math.floor((lastGroupPages - missing) / 2)
    : pageCount
  pages.splice(at, 0, ...Array<null>(missing).fill(null))
  return pages
}

const mirror = ({ left, right }: Side): Side => ({ left: right, right: left })

export function impose(pageCount: number, options: ImpositionOptions): Sheet[] {
  if (pageCount <= 0) return []
  const sheetCount = Math.ceil(pageCount / 4)
  const booklet = options.binding === 'booklet'
  const sizes = booklet ? groupSizes(sheetCount, options.sheetsPerGroup) : [sheetCount]
  // "Middle" means the centre fold, which a cut book does not have.
  const placement = !booklet && options.blanks === 'middle' ? 'end' : options.blanks
  const pages = pad(pageCount, sheetCount * 4, placement, sizes[sizes.length - 1] * 4)

  const sheets: Sheet[] = []
  let start = 0
  sizes.forEach((size, group) => {
    const own = pages.slice(start, start + size * 4)
    start += size * 4
    for (let i = 0; i < size; i++) {
      const first = 2 * i
      const [front, back]: [Side, Side] = booklet
        ? [{ left: own[own.length - 1 - first], right: own[first] }, { left: own[first + 1], right: own[own.length - 2 - first] }]
        : [{ left: own[first], right: own[2 * size + first] }, { left: own[2 * size + first + 1], right: own[first + 1] }]
      const rtl = options.direction === 'rtl'
      sheets.push({ index: sheets.length, group, front: rtl ? mirror(front) : front, back: rtl ? mirror(back) : back })
    }
  })
  return sheets
}

/**
 * The order to print one side of the sheets in. Backs go in the order that leaves the finished stack ready to
 * fold, and fronts in the order that puts each one behind its own back.
 */
export function printOrder<T>(sheets: T[], face: 'front' | 'back', printer: { reverseBacks: boolean; reverseStack: boolean }): T[] {
  const reversed = face === 'back' ? printer.reverseStack : printer.reverseStack !== printer.reverseBacks
  return reversed ? sheets.toReversed() : sheets
}

/** The stack after its fronts are printed, from top to bottom, with the printed side facing you. */
export function printedStack<T>(sheets: T[], printer: { reverseBacks: boolean }): T[] {
  return printer.reverseBacks ? sheets : sheets.toReversed()
}

/** Splits the job into print-flip-print rounds. A folded group is never split across two rounds. */
export function batches(sheets: Sheet[], binding: Binding, maxSheets: number): Sheet[][] {
  const limit = Math.max(1, Math.floor(maxSheets))
  const units: Sheet[][] = []
  for (const sheet of sheets) {
    const last = units[units.length - 1]
    if (binding === 'booklet' && last && last[0].group === sheet.group) last.push(sheet)
    else units.push([sheet])
  }
  const result: Sheet[][] = []
  for (const unit of units) {
    const last = result[result.length - 1]
    if (last && last.length + unit.length <= limit) last.push(...unit)
    else result.push([...unit])
  }
  return result
}
