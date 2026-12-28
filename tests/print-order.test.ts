import { expect, test } from 'vitest'
import { printOrder } from '../src/core/imposition'

/** One sheet as it lies in a pile. Null is a side with no print. */
interface Paper { up: string | null; down: string | null }
/** Piles are listed from top to bottom. */
type Pile = Paper[]

interface Mechanics {
  /** Prints the side that faces you in the feeder. Otherwise the side facing away. */
  printsUpperSide: boolean
  landsPrintUp: boolean
  takesTopSheet: boolean
  driverReverses: boolean
}

const turn = ({ up, down }: Paper): Paper => ({ up: down, down: up })
const turnPile = (pile: Pile): Pile => pile.toReversed().map(turn)
const blank = (n: number): Pile => Array.from({ length: n }, () => ({ up: null, down: null }))

/** Prints one side of every sheet. Returns null when a side that already has print would be printed over. */
function print(printer: Mechanics, feeder: Pile, pages: string[]): Pile | null {
  const left = [...feeder]
  const tray: Pile = []
  for (const page of printer.driverReverses ? pages.toReversed() : pages) {
    const sheet = (printer.takesTopSheet ? left.shift() : left.pop())!
    const [target, other] = printer.printsUpperSide ? [sheet.up, sheet.down] : [sheet.down, sheet.up]
    if (target !== null) return null
    tray.unshift(printer.landsPrintUp ? { up: page, down: other } : { up: other, down: page })
  }
  return tray
}

function bothSides(printer: Mechanics, turnOver: boolean, fronts: string[], backs: string[]): Pile | null {
  const stack = print(printer, blank(fronts.length), fronts)!
  return print(printer, turnOver ? turnPile(stack) : stack, backs)
}

const backsUp = (pile: Pile): Pile => (pile[0].up!.startsWith('BACK') ? pile : turnPile(pile))

/** Does the 2-sheet printer test and answers its questions by looking at the paper. */
function learn(printer: Mechanics) {
  for (const turnOver of [true, false]) {
    const pile = bothSides(printer, turnOver, ['FRONT 1', 'FRONT 2'], ['BACK 1', 'BACK 2'])
    if (!pile) continue
    const seen = backsUp(pile)
    return { turnOver, reverseStack: seen[0].up === 'BACK 1', reverseBacks: seen.find((s) => s.down === 'FRONT 1')!.up === 'BACK 2' }
  }
  throw new Error('No way to print both sides')
}

const yesNo = [true, false]
const printers = yesNo.flatMap((printsUpperSide) => yesNo.flatMap((landsPrintUp) => yesNo.flatMap((takesTopSheet) =>
  yesNo.map((driverReverses): Mechanics => ({ printsUpperSide, landsPrintUp, takesTopSheet, driverReverses })))))

test.each(printers)('the finished stack is ready to fold: %o', (printer) => {
  const profile = learn(printer)
  for (const count of [1, 2, 5]) {
    const sheets = Array.from({ length: count }, (_, i) => i + 1)
    const pile = bothSides(printer, profile.turnOver,
      printOrder(sheets, 'front', profile).map((n) => `FRONT ${n}`), printOrder(sheets, 'back', profile).map((n) => `BACK ${n}`))
    // Sheet 1 is the outside of the book, so with the backs up it lies at the bottom.
    expect(backsUp(pile!)).toEqual(sheets.toReversed().map((n) => ({ up: `BACK ${n}`, down: `FRONT ${n}` })))
  }
})

test('the Epson L3250 prints sheet 1 first on both sides', () => {
  const profile = learn({ printsUpperSide: true, landsPrintUp: true, takesTopSheet: true, driverReverses: false })
  expect(profile).toEqual({ turnOver: true, reverseStack: false, reverseBacks: false })
  expect(printOrder([1, 2, 3], 'front', profile)).toEqual([1, 2, 3])
  expect(printOrder([1, 2, 3], 'back', profile)).toEqual([1, 2, 3])
})
