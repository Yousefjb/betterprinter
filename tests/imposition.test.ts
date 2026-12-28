import { describe, expect, test } from 'vitest'
import { batches, groupSizes, impose, type Binding, type BlankPlacement, type Direction, type ImpositionOptions, type Sheet } from '../src/core/imposition'

const options = (o: Partial<ImpositionOptions> = {}): ImpositionOptions =>
  ({ binding: 'booklet', direction: 'ltr', blanks: 'end', sheetsPerGroup: 'auto', ...o })

/** Shows each side as "left|right" with pages counted from 1 and "-" for blanks. */
const show = (sheets: Sheet[]) => sheets.flatMap((s) => [s.front, s.back].map(({ left, right }) =>
  `${left === null ? '-' : left + 1}|${right === null ? '-' : right + 1}`))

/** Folds or cuts the printed sheets like a person would, then reads the book from its first page. */
function read(sheets: Sheet[], binding: Binding, direction: Direction): (number | null)[] {
  const ltr = direction === 'ltr'
  // The half that carries the earlier page, seen from the front, is the right one in an English booklet.
  const half = (s: Sheet, name: 'left' | 'right') => {
    // Behind the front's left half is the back's right half.
    const other = name === 'left' ? 'right' : 'left'
    return [s.front[name], s.back[other]]
  }
  if (binding === 'cut-stack') {
    const [firstPile, secondPile] = ltr ? (['left', 'right'] as const) : (['right', 'left'] as const)
    return [...sheets.flatMap((s) => half(s, firstPile)), ...sheets.flatMap((s) => half(s, secondPile))]
  }
  const groups = Map.groupBy(sheets, (s) => s.group)
  return [...groups.values()].flatMap((group) => {
    const [opening, closing] = ltr ? (['right', 'left'] as const) : (['left', 'right'] as const)
    return [...group.flatMap((s) => half(s, opening)), ...group.toReversed().flatMap((s) => half(s, closing).toReversed())]
  })
}

describe('10-page book', () => {
  test('English booklet', () => {
    expect(show(impose(10, options()))).toEqual(['-|1', '2|-', '10|3', '4|9', '8|5', '6|7'])
  })
  test('Arabic booklet is mirrored', () => {
    expect(show(impose(10, options({ direction: 'rtl' })))).toEqual(['1|-', '-|2', '3|10', '9|4', '5|8', '7|6'])
  })
  test('blanks in the middle put page 10 beside page 1', () => {
    expect(show(impose(10, options({ blanks: 'middle' })))).toEqual(['10|1', '2|9', '8|3', '4|7', '6|5', '-|-'])
  })
  test('the last page can stay on the back cover', () => {
    expect(show(impose(10, options({ blanks: 'before-last' })))).toEqual(['10|1', '2|-', '-|3', '4|9', '8|5', '6|7'])
  })
  test('English cut and stack', () => {
    expect(show(impose(10, options({ binding: 'cut-stack' })))).toEqual(['1|7', '8|2', '3|9', '10|4', '5|-', '-|6'])
  })
  test('Arabic cut and stack', () => {
    expect(show(impose(10, options({ binding: 'cut-stack', direction: 'rtl' })))).toEqual(['7|1', '2|8', '9|3', '4|10', '-|5', '6|-'])
  })
})

test('every book from 1 to 400 pages reads in order after folding or cutting', () => {
  for (const binding of ['booklet', 'cut-stack'] as Binding[])
    for (const direction of ['ltr', 'rtl'] as Direction[])
      for (const blanks of ['end', 'middle', 'before-last'] as BlankPlacement[])
        for (const sheetsPerGroup of ['auto', 1, 4, 7] as const)
          for (let pages = 1; pages <= 400; pages++) {
            const sheets = impose(pages, options({ binding, direction, blanks, sheetsPerGroup }))
            const order = read(sheets, binding, direction)
            const label = `${binding} ${direction} ${blanks} ${sheetsPerGroup} ${pages}`
            if (order.length !== Math.ceil(pages / 4) * 4) throw new Error(`${label}: wrong length`)
            const printed = order.filter((p) => p !== null)
            if (printed.length !== pages || printed.some((p, i) => p !== i)) throw new Error(`${label}: ${order}`)
            if (blanks === 'end' && order.slice(0, pages).includes(null)) throw new Error(`${label}: early blank`)
          }
})

test('long books split into even groups', () => {
  expect(groupSizes(8, 'auto')).toEqual([8])
  expect(groupSizes(75, 'auto')).toEqual(Array(15).fill(5))
  expect(groupSizes(11, 'auto')).toEqual([4, 4, 3])
})

test('rounds never split a folded group', () => {
  const sheets = impose(300, options())
  expect(batches(sheets, 'booklet', 5).map((b) => b.length)).toEqual(Array(15).fill(5))
  expect(batches(sheets, 'booklet', 12).map((b) => b.length)).toEqual([...Array(7).fill(10), 5])
  expect(batches(impose(300, options({ binding: 'cut-stack' })), 'cut-stack', 10).map((b) => b.length)).toEqual([...Array(7).fill(10), 5])
})
