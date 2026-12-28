import { beforeAll, expect, test } from 'vitest'
import { impose, type Binding, type Direction } from '../src/core/imposition'
import { SPREAD, mm } from '../src/core/layout'
import { NO_PAGE_NUMBERS, pageNumber } from '../src/core/pageNumbers'
import { detectDirection } from '../src/core/direction'
import { composeSides, inkBounds, measure, planContent, type Orientation, type PageLayout } from '../src/engine/compose'
import { Pdfium, type Bitmap, type PdfDocument } from '../src/engine/pdfium'
import { sample, savePng } from './helpers'

let lib: Pdfium
beforeAll(async () => { lib = await Pdfium.load() })

const layoutFor = (binding: Binding, direction: Direction, trimMargins = true): PageLayout =>
  ({ binding, direction, trimMargins, margins: { outerMm: 8, spineMm: 14 }, pageNumbers: NO_PAGE_NUMBERS })

async function compose(doc: PdfDocument, layout: PageLayout, orientation: Orientation) {
  const contents = Array.from({ length: doc.pageCount }, (_, i) => doc.withPage(i, measure))
  const { boxes, scale } = planContent(contents, layout)
  const sheets = impose(doc.pageCount, { binding: layout.binding, direction: layout.direction, blanks: 'end', sheetsPerGroup: 'auto' })
  const sides = sheets.flatMap((s) => [{ side: s.front, face: 'front' as const }, { side: s.back, face: 'back' as const }])
  return lib.open((await composeSides(lib, sides, (index) => ({ doc, index, box: boxes[index] }), scale, layout, orientation)).save())
}

const allSides = (doc: PdfDocument) => Array.from({ length: doc.pageCount }, (_, i) => doc.withPage(i, (p) => p.renderAt(50)))

/** Turns a picture a quarter turn clockwise. */
function clockwise(b: Bitmap): Bitmap {
  const out = { width: b.height, height: b.width, data: new Uint8Array(b.data.length) }
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++)
    out.data.set(b.data.subarray((y * b.width + x) * 4, (y * b.width + x) * 4 + 4), (x * out.width + (b.height - 1 - y)) * 4)
  return out
}

test.each([['english', 'ltr'], ['arabic', 'rtl']] as const)('%s book lands on the right halves', async (name, direction) => {
  const doc = lib.open(await sample(name))
  expect(doc.pageCount).toBe(10)
  expect(detectDirection(doc.withPage(0, (p) => p.textOf()))).toBe(direction)

  const spread = await compose(doc, layoutFor('booklet', direction), 'spread')
  await savePng(`${name}-booklet`, allSides(spread), 2)
  expect(spread.pageCount).toBe(6)
  // Sheet 1 front holds only page 1: on the right in English, on the left in Arabic.
  const ink = inkBounds(spread.withPage(0, (p) => p.renderAt(72)))!
  if (direction === 'ltr') expect(ink.left).toBeGreaterThan(SPREAD.width / 2)
  else expect(ink.right).toBeLessThan(SPREAD.width / 2)
  // Sheet 2 front holds page 10 and page 3.
  const text = spread.withPage(2, (p) => p.textOf())
  if (direction === 'ltr') { expect(text).toContain('Chapter 10'); expect(text).toContain('Chapter 3') }
})

test('ink stays inside the margins on every side', async () => {
  for (const binding of ['booklet', 'cut-stack'] as const) {
    const spread = await compose(lib.open(await sample('english')), layoutFor(binding, 'ltr'), 'spread')
    for (let i = 0; i < spread.pageCount; i++) {
      const ink = inkBounds(spread.withPage(i, (p) => p.renderAt(72)))
      if (!ink) continue
      expect(ink.left).toBeGreaterThanOrEqual(mm(8) - 1)
      expect(ink.right).toBeLessThanOrEqual(SPREAD.width - mm(8) + 1)
      expect(ink.top).toBeGreaterThanOrEqual(mm(8) - 1)
      expect(ink.bottom).toBeLessThanOrEqual(SPREAD.height - mm(8) + 1)
    }
  }
})

test('portrait paper is the same spread, turned', async () => {
  const doc = lib.open(await sample('english'))
  const spread = (await compose(doc, layoutFor('booklet', 'ltr'), 'spread')).withPage(2, (p) => p.renderAt(72))
  const portrait = (await compose(doc, layoutFor('booklet', 'ltr'), 'portrait')).withPage(2, (p) => p.renderAt(72))
  const flipped = (await compose(doc, layoutFor('booklet', 'ltr'), 'portrait-flipped')).withPage(2, (p) => p.renderAt(72))
  const bounds = (b: Bitmap) => Object.values(inkBounds(b)!)
  const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThanOrEqual(2))
  near(bounds(clockwise(portrait)), bounds(spread))
  near(bounds(clockwise(clockwise(clockwise(flipped)))), bounds(spread))
})

test('sideways and cropped pages keep their look', async () => {
  const doc = lib.open(await sample('english'))
  doc.withPage(0, (p) => lib.api.FPDFPage_SetRotation(p.handle, 1))
  doc.withPage(1, (p) => lib.api.FPDFPage_SetCropBox(p.handle, 60, 400, 540, 800))
  const turned = lib.open(doc.save())
  turned.withPage(0, (p) => expect(p.width).toBeGreaterThan(p.height))
  const spread = await compose(turned, layoutFor('booklet', 'ltr', false), 'spread')
  await savePng('turned-and-cropped', allSides(spread), 2)
  const right = inkBounds(spread.withPage(0, (p) => p.renderAt(72)))!
  // Page 2 shows only its cropped area, so its lower half and page number are gone.
  expect(spread.withPage(1, (p) => p.objects().length)).toBeGreaterThan(0)
  const left = inkBounds(spread.withPage(1, (p) => p.renderAt(72)))!
  expect(left.right).toBeLessThan(SPREAD.width / 2)
  expect(left.left).toBeGreaterThan(mm(8) - 1)
  expect((left.right - left.left) / (left.bottom - left.top)).toBeGreaterThan(0.9)
  // A landscape page fitted on a portrait half is wide and short.
  expect(right.right - right.left).toBeGreaterThan(right.bottom - right.top)
  expect(right.left).toBeGreaterThan(SPREAD.width / 2)
})

test('page numbers follow the reading order, skip blanks, and never touch the text', async () => {
  for (const [name, direction] of [['english', 'ltr'], ['arabic', 'rtl']] as const) {
    const doc = lib.open(await sample(name))
    const layout = { ...layoutFor('booklet', direction), pageNumbers: { ...NO_PAGE_NUMBERS, position: 'outside' as const, first: 101 } }
    const spread = await compose(doc, layout, 'spread')
    await savePng(`numbers-${name}`, allSides(spread), 2)
    const digits = (n: number) => pageNumber(n, layout.pageNumbers, direction)!
    // Sheet 2 front: pages 10 and 3 in English, mirrored in Arabic. The numbers sit in the outer corners.
    const found = spread.withPage(2, (p) => p.objects().filter((o) => o.kind === 'text' && o.parent === 0)).sort((a, b) => a.bounds.left - b.bounds.left)
    expect(found).toHaveLength(2)
    expect(found[0].bounds.left).toBeCloseTo(mm(8), 0)
    expect(found[1].bounds.right).toBeCloseTo(SPREAD.width - mm(8), 0)
    const text = spread.withPage(2, (p) => p.textOf())
    expect(text).toContain(digits(9))
    expect(text).toContain(digits(2))
    // The strip between the number and the page content stays empty.
    const view = spread.withPage(2, (p) => p.renderAt(144))
    const row = Math.round((SPREAD.height - mm(8) - 9) * 2)
    for (let x = 0; x < view.width; x++) expect(view.data[(row * view.width + x) * 4]).toBe(255)
    // Sheet 1 front has page 1 and a blank, so only one number.
    expect(spread.withPage(0, (p) => p.objects().filter((o) => o.kind === 'text' && o.parent === 0))).toHaveLength(1)
  }
  expect(pageNumber(0, { ...NO_PAGE_NUMBERS, position: 'center', skipFirst: true }, 'ltr')).toBeNull()
  expect(pageNumber(1, { ...NO_PAGE_NUMBERS, position: 'center', skipFirst: true }, 'ltr')).toBe('2')
  expect(pageNumber(11, { ...NO_PAGE_NUMBERS, position: 'center' }, 'rtl')).toBe('١٢')
  expect(pageNumber(11, { ...NO_PAGE_NUMBERS, position: 'center', arabicDigits: false }, 'rtl')).toBe('12')
})

test('page numbers turn with the paper', async () => {
  const doc = lib.open(await sample('english'))
  const layout = { ...layoutFor('booklet', 'ltr'), pageNumbers: { ...NO_PAGE_NUMBERS, position: 'center' as const } }
  const number = async (o: Orientation) => (await compose(doc, layout, o)).withPage(0, (p) => p.objects().find((x) => x.kind === 'text' && x.parent === 0)!.bounds)
  const spread = await number('spread'), portrait = await number('portrait')
  expect(portrait.bottom).toBeCloseTo(spread.left, 0)
  expect(portrait.right).toBeCloseTo(595.28 - spread.bottom, 0)
})

test('a short last page starts at the top, like the others', async () => {
  const full = lib.open(await sample('english'))
  for (const pages of [2, 3, 5]) {
    const doc = lib.create()
    doc.importPages(full, Array.from({ length: pages }, (_, i) => i))
    // Keep only the heading and first line of the last page.
    doc.withPage(pages - 1, (p) => {
      for (const o of p.objects().reverse()) if (o.bounds.top < 690) p.remove(o)
      p.commit()
    })
    const book = lib.open(doc.save())
    const layout = layoutFor('cut-stack', 'ltr')
    const contents = Array.from({ length: pages }, (_, i) => book.withPage(i, measure))
    const { boxes } = planContent(contents, layout)
    for (const box of boxes) {
      expect(box.top).toBeCloseTo(boxes[0].top, 0)
      expect(box.bottom).toBeCloseTo(boxes[0].bottom, 0)
    }
  }
})
