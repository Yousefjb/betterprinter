import { beforeAll, expect, test } from 'vitest'
import { impose, type Binding, type Direction } from '../src/core/imposition'
import { SPREAD, mm } from '../src/core/layout'
import { detectDirection } from '../src/core/direction'
import { composeSides, inkBounds, measure, planContent, type Orientation, type PageLayout } from '../src/engine/compose'
import { Pdfium, type Bitmap, type PdfDocument } from '../src/engine/pdfium'
import { sample, savePng } from './helpers'

let lib: Pdfium
beforeAll(async () => { lib = await Pdfium.load() })

const layoutFor = (binding: Binding, direction: Direction, trimMargins = true): PageLayout =>
  ({ binding, direction, trimMargins, margins: { outerMm: 8, spineMm: 14 } })

function compose(doc: PdfDocument, layout: PageLayout, orientation: Orientation) {
  const contents = Array.from({ length: doc.pageCount }, (_, i) => doc.withPage(i, measure))
  const { boxes, scale } = planContent(contents, layout)
  const sheets = impose(doc.pageCount, { binding: layout.binding, direction: layout.direction, blanks: 'end', sheetsPerGroup: 'auto' })
  const sides = sheets.flatMap((s) => [{ side: s.front, face: 'front' as const }, { side: s.back, face: 'back' as const }])
  return lib.open(composeSides(lib, sides, (index) => ({ doc, index, box: boxes[index] }), scale, layout, orientation).save())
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

  const spread = compose(doc, layoutFor('booklet', direction), 'spread')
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
    const spread = compose(lib.open(await sample('english')), layoutFor(binding, 'ltr'), 'spread')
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
  const spread = compose(doc, layoutFor('booklet', 'ltr'), 'spread').withPage(2, (p) => p.renderAt(72))
  const portrait = compose(doc, layoutFor('booklet', 'ltr'), 'portrait').withPage(2, (p) => p.renderAt(72))
  const flipped = compose(doc, layoutFor('booklet', 'ltr'), 'portrait-flipped').withPage(2, (p) => p.renderAt(72))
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
  const spread = compose(turned, layoutFor('booklet', 'ltr', false), 'spread')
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
