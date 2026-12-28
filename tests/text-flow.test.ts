import { describe, expect, test } from 'vitest'
import { groupText, joinUnderlines } from '../src/core/blocks'
import { PLAIN } from '../src/core/format'
import { closeGaps, findFrames, groupUnits, isPageNumber } from '../src/core/gaps'
import { flowBlock, paragraphs, visualOrder, type Line, type Word } from '../src/core/textFlow'
import { transformRect, type Rect } from '../src/engine/geometry'

const PAGE = { left: 0, bottom: 0, right: 400, top: 600 }
const box = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom })

/** Builds lines from words of 5 points per letter, with 4-point spaces and 14 points between lines. */
function lines(texts: string[], rtl = false, edge = rtl ? 300 : 50): Line[] {
  return texts.map((text, i) => {
    const baseline = 500 - i * 14
    let x = edge
    const words: Word[] = text.split(' ').map((t) => {
      const w = t.length * 5
      const rect = rtl ? box(x - w, baseline + 8, x, baseline - 2) : box(x, baseline + 8, x + w, baseline - 2)
      x += rtl ? -(w + 4) : w + 4
      return { rect, text: t, rtl }
    })
    return { words, baseline, rect: words.map((w) => w.rect).reduce((a, b) => box(Math.min(a.left, b.left), a.top, Math.max(a.right, b.right), a.bottom)) }
  })
}
const TEXT = ['aaaa bbbb cccc dddd eeee', 'ffff gggg hhhh iiii jjjj', 'kkkk llll']
const column = { left: 50, right: 350 }
const placed = (rows: ReturnType<typeof flowBlock>) => rows.map((r) => r.slices.map((s) => transformRect(s.from, s.matrix)))

describe('changing the size of a paragraph', () => {
  test('bigger text wraps into more lines and stays in its column, with every word once and in order', () => {
    const source = lines(TEXT)
    const rows = flowBlock(source, column, false, false, { ...PLAIN, size: 1.5 })
    expect(rows.length).toBeGreaterThan(3)
    const words = source.flatMap((l) => l.words)
    // One piece can hold several neighbouring words.
    const order = rows.flatMap((r) => r.slices.flatMap((s) => words.flatMap((w, i) =>
      (w.rect.left > s.from.left && w.rect.right < s.from.right && w.rect.bottom + 5 > s.from.bottom && w.rect.top - 5 < s.from.top ? [i] : []))))
    expect(order).toEqual(words.map((_, i) => i))
    const right = Math.max(...source.map((l) => l.rect.right))
    for (const row of placed(rows)) for (const r of row) { expect(r.left).toBeGreaterThan(48); expect(r.right).toBeLessThan(right + 2) }
  })
  test('smaller text needs fewer lines', () => {
    expect(flowBlock(lines(TEXT), column, false, false, { ...PLAIN, size: 0.6 }).length).toBeLessThan(3)
  })
  test('a footnote mark stays in the margin and the text wraps beside it', () => {
    const [first, second] = lines(['[1] aaaa bbbb cccc dddd', 'eeee ffff gggg hhhh'])
    const move = (w: Word, dx: number): Word => ({ ...w, rect: { ...w.rect, left: w.rect.left + dx, right: w.rect.right + dx } })
    first.words = first.words.map((w, i) => (i ? move(w, 21) : w))
    second.words = second.words.map((w) => move(w, 40))
    for (const l of [first, second]) l.rect = { ...l.rect, left: l.words[0].rect.left, right: l.words.at(-1)!.rect.right }
    const rows = placed(flowBlock([first, second], column, false, false, { ...PLAIN, size: 1.3 }))
    expect(rows.length).toBeGreaterThan(2)
    expect(rows[0][0].left).toBeCloseTo(50, -1)
    const text = rows[0][1].left
    expect(text).toBeGreaterThan(90)
    for (const row of rows.slice(1)) expect(row[0].left).toBeCloseTo(text, 0)
  })
  test('Arabic wraps from the right', () => {
    const rows = placed(flowBlock(lines(TEXT, true), { left: 0, right: 300 }, true, false, { ...PLAIN, size: 1.5 }))
    for (const row of rows) expect(Math.max(...row.map((r) => r.right))).toBeCloseTo(300, -1)
    // The first word read is the rightmost one.
    expect(rows[0].at(-1)!.right).toBeGreaterThan(rows[0][0].right)
  })
  test('code keeps its lines', () => {
    expect(flowBlock(lines(TEXT), column, false, true, { ...PLAIN, size: 1.2 })).toHaveLength(3)
  })
  test('separate paragraphs and list items are not merged', () => {
    expect(paragraphs(lines(['aaaa bbbb cccc dddd eeee', 'ffff', 'gggg hhhh']), false, 4)).toHaveLength(2)
    expect(paragraphs(lines(['• aaaa bbbb cccc dddd', '• bbbb cccc dddd eeee']), false, 4)).toHaveLength(2)
  })
})

test('alignment and line spacing', () => {
  const centred = placed(flowBlock(lines(['aaaa bbbb']), column, false, false, { ...PLAIN, align: 'center' }))[0][0]
  expect((centred.left + centred.right) / 2).toBeCloseTo(200, 0)
  const end = placed(flowBlock(lines(['aaaa bbbb']), column, false, false, { ...PLAIN, align: 'end' }))[0][0]
  expect(end.right).toBeCloseTo(350, -1)
  const loose = flowBlock(lines(TEXT), column, false, false, { ...PLAIN, line: 2 })
  expect(loose[1].top - loose[0].top).toBeCloseTo(28, 3)
})

test('English words inside an Arabic line keep their order', () => {
  const word = (text: string, rtl: boolean): Word => ({ text, rtl, rect: PAGE })
  const line = [word('ا', true), word('big', false), word('book', false), word('ب', true)]
  expect(visualOrder(line, true).map((w) => w.text)).toEqual(['ب', 'big', 'book', 'ا'])
})

describe('closing gaps', () => {
  const move = (rects: Rect[], removed: number[], heights: Record<number, number> = {}) => {
    const units = groupUnits(rects, PAGE)
    const tops = closeGaps(units, (u) => ({
      removed: units[u].items.every((i) => removed.includes(i)), above: 0,
      height: heights[units[u].items[0]] ?? units[u].rect.top - units[u].rect.bottom
    }))
    return rects.map((_, i) => { const u = units.findIndex((x) => x.items.includes(i)); return tops[u] - units[u].rect.top })
  }
  const heading = box(50, 580, 350, 560), picture = box(50, 540, 350, 400), text = box(50, 380, 350, 200), number = box(190, 30, 210, 20)

  test('text moves up into the place of a removed picture, and the page number stays', () => {
    expect(move([heading, picture, text, number], [1])).toEqual([0, 0, 160, 0])
  })
  test('text moves down when the block above grows', () => {
    expect(move([heading, picture, text], [], { 0: 50 })).toEqual([0, -30, -30])
  })
  test('columns move on their own', () => {
    const left = box(50, 540, 190, 400), right = box(210, 540, 350, 400), leftText = box(50, 380, 190, 200), rightText = box(210, 380, 350, 200)
    expect(move([heading, left, right, leftText, rightText], [1])).toEqual([0, 0, 0, 160, 0])
  })
  test('text below two columns waits for the longer one', () => {
    const left = box(50, 540, 190, 400), right = box(210, 540, 350, 450), wide = box(50, 380, 350, 200)
    expect(move([left, right, wide], [0])[2]).toBe(0)
  })
  test('a box and the text in it are one thing', () => {
    const panel = box(50, 540, 350, 400), code = box(60, 530, 300, 410)
    expect(move([heading, panel, code, text], [1, 2])).toEqual([0, 0, 0, 160])
    expect(move([heading, panel, code, text], [2])[3]).toBe(0)
  })
})

test('underlines and footnote marks belong to their paragraph', () => {
  const blocks = groupText([{ id: 'mark', rect: box(50, 500, 62, 490) }, { id: 'note', rect: box(90, 500, 340, 488) }, { id: 'more', rect: box(90, 484, 300, 472) }])
  expect(blocks).toHaveLength(1)
  expect(blocks[0].ids.toSorted()).toEqual(['mark', 'more', 'note'])
  const rest = joinUnderlines(blocks, [{ id: 'link', rect: box(120, 488, 160, 487) }, { id: 'rule', rect: box(20, 460, 380, 459) }])
  expect(rest.map((r) => r.id)).toEqual(['rule'])
  expect(blocks[0].ids).toContain('link')
})

test('page frames are told apart from tall boxes that belong to the text', () => {
  const title = box(50, 580, 350, 560), body = box(50, 540, 350, 60)
  const frame = box(30, 590, 370, 40), side = box(28, 590, 31, 40), codeBox = box(45, 545, 355, 55)
  expect([...findFrames([title, body, frame, side, codeBox], [false, false, true, true, true], PAGE)]).toEqual([2, 3])
})

test('footers are told apart from the last lines of a full page', () => {
  const paragraphs = [box(50, 560, 350, 520), box(50, 508, 350, 460), box(50, 448, 350, 80)]
  const last = box(50, 58, 350, 48), number = box(195, 58, 205, 50)
  const fixed = (low: Rect, isNumber: boolean, above = 68) =>
    groupUnits([...paragraphs.slice(0, 2), { ...paragraphs[2], bottom: above }, low], PAGE, [false, false, false, isNumber]).at(-1)!.fixed
  expect(fixed(last, false)).toBe(false)
  expect(fixed(number, true)).toBe(true)
  expect(fixed(last, false, 120)).toBe(true)
  for (const text of ['12', '- 12 -', 'Page 3 of 9', 'xiv', '١٢', '3 / 9']) expect(isPageNumber(text)).toBe(true)
  for (const text of ['Before 2025.', '[4] I am', 'mix of words', '']) expect(isPageNumber(text)).toBe(false)
})
