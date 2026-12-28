import { expect, test } from 'vitest'
import { printOrder, printedStack } from '../src/core/imposition'
import { A4, SPREAD, TO_PORTRAIT } from '../src/core/layout'
import { learn } from '../src/core/printerTest'
import { multiply } from '../src/engine/geometry'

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

/** Holds a stack with one side towards you, whichever way it came out of the printer. */
const facing = (pile: Pile, side: (paper: Paper) => boolean): Pile => (side(pile[0]) ? pile : turnPile(pile))

/** `turnOver` is what the flip guide asks for: the empty side, or the printed side, towards you in the feeder. */
function bothSides(printer: Mechanics, turnOver: boolean, fronts: string[], backs: string[]): Pile | null {
  const stack = print(printer, blank(fronts.length), fronts)!
  return print(printer, facing(stack, (p) => (p.up === null) === turnOver), backs)
}

const backsUp = (pile: Pile): Pile => facing(pile, (p) => /^(BACK|1|2)/.test(p.up!))

/** Does the 2-sheet printer test and answers its questions by looking at the paper. */
function doTest(printer: Mechanics) {
  for (const turnOver of [true, false]) {
    const pile = bothSides(printer, turnOver, ['A', 'B'], ['1', '2'])
    if (!pile) continue
    const [top] = backsUp(pile)
    return { turnOver, ...learn({ number: top.up === '1' ? 1 : 2, letter: top.down as 'A' | 'B', upright: true }) }
  }
  throw new Error('No way to print both sides')
}

const yesNo = [true, false]
const printers = yesNo.flatMap((printsUpperSide) => yesNo.flatMap((landsPrintUp) => yesNo.flatMap((takesTopSheet) =>
  yesNo.map((driverReverses): Mechanics => ({ printsUpperSide, landsPrintUp, takesTopSheet, driverReverses })))))

test.each(printers)('the finished stack is ready to fold: %o', (printer) => {
  const profile = doTest(printer)
  for (const count of [1, 2, 5]) {
    const sheets = Array.from({ length: count }, (_, i) => i + 1)
    const pile = bothSides(printer, profile.turnOver,
      printOrder(sheets, 'front', profile).map((n) => `FRONT ${n}`), printOrder(sheets, 'back', profile).map((n) => `BACK ${n}`))
    // Sheet 1 is the outside of the book, so with the backs up it lies at the bottom.
    expect(backsUp(pile!)).toEqual(sheets.toReversed().map((n) => ({ up: `BACK ${n}`, down: `FRONT ${n}` })))
  }
})

test.each(printers)('the flip guide names the sheet that is really on top: %o', (printer) => {
  const profile = doTest(printer)
  for (const count of [1, 2, 5]) {
    const sheets = Array.from({ length: count }, (_, i) => i + 1)
    const pile = print(printer, blank(count), printOrder(sheets, 'front', profile).map((n) => `FRONT ${n}`))!
    expect(facing(pile, (p) => p.up !== null).map((p) => p.up)).toEqual(printedStack(sheets, profile).map((n) => `FRONT ${n}`))
  }
})

test('the right-hand page of a front is at the top of the paper, where the test sheets have their strip', () => {
  const [, , , , , y] = multiply([1, 0, 0, 1, SPREAD.width, 0], TO_PORTRAIT)
  expect(y).toBeCloseTo(A4.height)
})

test('the Epson L3250 prints sheet 1 first on both sides', () => {
  const profile = doTest({ printsUpperSide: true, landsPrintUp: true, takesTopSheet: true, driverReverses: false })
  expect(profile).toMatchObject({ turnOver: true, reverseStack: false, reverseBacks: false })
  expect(printOrder([1, 2, 3], 'front', profile)).toEqual([1, 2, 3])
  expect(printOrder([1, 2, 3], 'back', profile)).toEqual([1, 2, 3])
})
