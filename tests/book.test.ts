import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, expect, test } from 'vitest'
import { BookEngine } from '../src/engine/book'
import { inkBounds } from '../src/engine/compose'
import { PLAIN } from '../src/core/format'
import { Pdfium } from '../src/engine/pdfium'
import { DEFAULT_SETTINGS, UNTESTED_PROFILE, noEdits } from '../src/shared/types'
import { savePng } from './helpers'

let engine: BookEngine
let folder: string
beforeAll(async () => { engine = await BookEngine.start(); folder = await mkdtemp(join(tmpdir(), 'bp-')) })
const path = (name: string) => fileURLToPath(new URL(`./samples/${name}.pdf`, import.meta.url))
const read = async (file: string) => (await Pdfium.load()).open(new Uint8Array(await readFile(file)))

test('opens books and knows their reading direction', async () => {
  expect(await engine.open(path('arabic'))).toMatchObject({ title: 'arabic', pageCount: 10, direction: 'rtl' })
  expect(await engine.open(path('english'))).toMatchObject({ pageCount: 10, direction: 'ltr' })
})

test('backs follow the printer profile', async () => {
  const { id } = await engine.open(path('english'))
  const pages = async (reverseStack: boolean, flipBacks: boolean) => {
    const file = join(folder, `${reverseStack}-${flipBacks}.pdf`)
    await engine.write(id, noEdits(10), DEFAULT_SETTINGS, [0, 1, 2], 'back', { ...UNTESTED_PROFILE, reverseStack, flipBacks }, file)
    const doc = await read(file)
    return Array.from({ length: doc.pageCount }, (_, i) => doc.withPage(i, (p) => ({
      size: [Math.round(p.width), Math.round(p.height)], chapters: p.textOf().match(/Chapter \d+/g), ink: inkBounds(p.renderAt(36))!
    })))
  }
  const normal = await pages(false, false)
  expect(normal.map((p) => p.chapters?.toSorted())).toEqual([['Chapter 2'], ['Chapter 4', 'Chapter 9'], ['Chapter 6', 'Chapter 7']])
  expect(normal[0].size).toEqual([595, 842])
  expect((await pages(true, false)).map((p) => p.chapters?.length)).toEqual([2, 2, 1])
  // Page 2 sits alone on its side: at one end of the paper normally, at the other end when flipped.
  const flipped = await pages(false, true)
  expect(normal[0].ink.top).toBeGreaterThan(200)
  expect(flipped[0].ink.bottom).toBeLessThan(220)
})

test('page 1 is at the end of the paper that goes back in first', async () => {
  const { id } = await engine.open(path('english'))
  const file = join(folder, 'first-front.pdf')
  await engine.write(id, noEdits(10), DEFAULT_SETTINGS, [0], 'front', UNTESTED_PROFILE, file)
  // Page 1 shares this side with a blank page.
  const ink = (await read(file)).withPage(0, (p) => inkBounds(p.renderAt(36))!)
  expect(ink.bottom).toBeLessThan(220)
})

test('deleted and reordered pages', async () => {
  const { id } = await engine.open(path('english'))
  const file = join(folder, 'order.pdf')
  await engine.write(id, { ...noEdits(10), order: [4, 0, 9] }, DEFAULT_SETTINGS, [0], 'front', UNTESTED_PROFILE, file)
  expect((await read(file)).withPage(0, (p) => p.textOf())).toContain('Chapter 5')
})

test('a paragraph is one item', async () => {
  const { id } = await engine.open(path('english'))
  const text = (await engine.items(id, 0, noEdits(10), DEFAULT_SETTINGS)).filter((i) => i.kind === 'text')
  // Heading, two paragraphs, page number.
  expect(text).toHaveLength(4)
})

test('test sheets have letters on the front, numbers on the back, and mark the edge that goes in first', async () => {
  const views = []
  for (const face of ['front', 'back'] as const) {
    const file = join(folder, `${face}.pdf`)
    await engine.writeTest(face, file)
    const doc = await read(file)
    expect(doc.pageCount).toBe(2)
    const texts = [0, 1].map((n) => doc.withPage(n, (p) => p.textOf()))
    expect(texts.map((t) => t.match(/\b[AB12]\b/)?.[0])).toEqual(face === 'front' ? ['A', 'B'] : ['1', '2'])
    expect(texts.every((t) => t.includes('This edge goes back in first'))).toBe(face === 'front')
    views.push(doc.withPage(1, (p) => p.renderAt(40)))
  }
  await savePng('test-sheets', views)
})

test('books with a password', async () => {
  const lib = await Pdfium.load()
  const doc = await read(path('english'))
  lib.api.EPDF_SetEncryption(doc.handle, 'open-sesame', 'owner', 0xfffffffc)
  const file = join(folder, 'locked.pdf')
  await writeFile(file, doc.save())
  await expect(engine.open(file)).rejects.toMatchObject({ name: 'PasswordRequiredError' })
  await expect(engine.open(file, 'wrong')).rejects.toMatchObject({ name: 'PasswordRequiredError' })
  expect(await engine.open(file, 'open-sesame')).toMatchObject({ pageCount: 10 })
})

test('broken files are refused with a clear message', async () => {
  const file = join(folder, 'broken.pdf')
  await writeFile(file, 'not a pdf')
  await expect(engine.open(file)).rejects.toThrow('This file is not a readable PDF.')
})

test('a 300-page book stays fast and small', async () => {
  const lib = await Pdfium.load()
  const big = lib.create()
  const source = await read(path('code'))
  big.importPages(source, Array.from({ length: 300 }, (_, i) => i % 2))
  const file = join(folder, 'big.pdf')
  await writeFile(file, big.save())
  const { id } = await engine.open(file)
  const start = performance.now()
  const out = join(folder, 'big-out.pdf')
  await engine.write(id, noEdits(300), DEFAULT_SETTINGS, [0, 1, 2, 3, 4], 'front', UNTESTED_PROFILE, out)
  const first = performance.now() - start
  await engine.write(id, noEdits(300), DEFAULT_SETTINGS, [5, 6, 7, 8, 9], 'front', UNTESTED_PROFILE, out)
  const second = performance.now() - start - first
  const megabytes = (await stat(out)).size / 1e6
  console.log(`first round ${Math.round(first)} ms, next round ${Math.round(second)} ms, ${megabytes.toFixed(1)} MB`)
  expect(first).toBeLessThan(30_000)
  expect(megabytes).toBeLessThan(20)
})

test('removing a picture from a PDF moves the text up, and the finished pages show it', async () => {
  const { id } = await engine.open(path('images'))
  const edits = noEdits(1)
  const before = await engine.items(id, 0, edits, DEFAULT_SETTINGS)
  const photo = before.filter((i) => i.kind === 'image').sort((a, b) => b.rect.top - a.rect.top)[0]
  const below = before.filter((i) => i.kind === 'text' && i.rect.top < photo.rect.bottom)[0]
  const changed = { ...edits, removed: { 0: photo.ids } }
  const after = await engine.items(id, 0, changed, DEFAULT_SETTINGS)
  const moved = after.find((i) => i.ids[0] === below.ids[0])!
  expect(moved.rect.top - photo.rect.top).toBeCloseTo(0, 0)
  expect(moved.text).toBe(below.text)
  expect(after.filter((i) => i.removed).map((i) => i.ids)).toEqual([photo.ids])
  const still = await engine.items(id, 0, { ...changed, closeGaps: false }, DEFAULT_SETTINGS)
  expect(still.find((i) => i.ids[0] === below.ids[0])!.rect.top).toBeCloseTo(below.rect.top, 0)
  const view = async (e: typeof edits) => (await engine.page(id, 0, 500, e, DEFAULT_SETTINGS)).image
  await savePng('gap-closed', [await view(edits), await view({ ...changed, closeGaps: false }), await view(changed)])
})

test.each([['english', 'ltr'], ['arabic', 'rtl']])('%s: enlarging a paragraph wraps it, keeps every word, and adds a page when needed', async (name) => {
  const { id } = await engine.open(path(name))
  const edits = noEdits(10)
  const items = (await engine.items(id, 0, edits, DEFAULT_SETTINGS)).filter((i) => i.kind === 'text').sort((a, b) => b.rect.top - a.rect.top)
  const [heading, first, second] = items
  const look = (size: number, extra = {}) => ({ ...PLAIN, size, ...extra })
  const bigger = { ...edits, formats: { 0: { [heading.ids[0]]: look(1, { align: 'center', italic: true }), [first.ids[0]]: look(1.4, { bold: true }) } } }
  const after = await engine.items(id, 0, bigger, DEFAULT_SETTINGS)
  const at = (item: typeof first) => after.find((i) => i.ids[0] === item.ids[0])!
  expect(at(first).rect.top - at(first).rect.bottom).toBeGreaterThan((first.rect.top - first.rect.bottom) * 1.6)
  expect(at(first).rect.right).toBeLessThanOrEqual(first.rect.right + 3)
  expect(at(first).rect.left).toBeGreaterThanOrEqual(first.rect.left - 3)
  expect(at(second).rect.top).toBeLessThan(second.rect.top - 40)
  const middle = (at(heading).rect.left + at(heading).rect.right) / 2
  expect(Math.abs(middle - (first.rect.left + first.rect.right) / 2)).toBeLessThan(6)
  const view = async (e: typeof edits, part = 0) => (await engine.page(id, 0, 560, e, DEFAULT_SETTINGS, part)).image

  const huge = { ...edits, formats: { 0: { [first.ids[0]]: look(2.2), [second.ids[0]]: look(2.2) } } }
  await savePng(`format-${name}`, [await view(edits), await view(bigger), await view(huge), await view(huge, 1)], 4)
  const pages = await engine.pages(id, huge, DEFAULT_SETTINGS)
  expect(pages[1]).toEqual({ source: 0, part: 1 })
  expect(pages.filter((p) => p.source === 1)).toEqual([{ source: 1, part: 0 }])
  const file = join(folder, `${name}-huge.pdf`)
  await engine.write(id, huge, DEFAULT_SETTINGS, [0], 'front', UNTESTED_PROFILE, file)
  expect((await read(file)).pageCount).toBe(1)
})

test('a frame around the page stays while its content closes up, and a box shrinks with what is in it', async () => {
  const { id } = await engine.open(path('framed'))
  const edits = noEdits(1)
  const all = await engine.items(id, 0, edits, DEFAULT_SETTINGS)
  const text = (items: typeof all, start: string) => items.find((i) => !i.removed && i.text.startsWith(start))!
  const photo = all.find((i) => i.kind === 'image')!
  const shapes = (items: typeof all) => items.filter((i) => i.kind === 'path').map((i) => ({ i, tall: i.rect.top - i.rect.bottom, wide: i.rect.right - i.rect.left }))
  const panel = shapes(all).filter((s) => s.tall > 40 && s.tall < 400 && s.wide > 200).sort((a, b) => b.tall - a.tall)[0]
  const frame = shapes(all).filter((s) => s.tall > 600)
  expect(frame.length).toBeGreaterThan(0)

  const noPhoto = { ...edits, removed: { 0: photo.ids } }
  const after = await engine.items(id, 0, noPhoto, DEFAULT_SETTINGS)
  const rise = text(after, 'First after').rect.top - text(all, 'First after').rect.top
  expect(rise).toBeGreaterThan(photo.rect.top - photo.rect.bottom)
  expect(text(after, 'Last on page').rect.top - text(all, 'Last on page').rect.top).toBeCloseTo(rise, 0)
  for (const f of frame) expect(after.find((i) => i.ids[0] === f.i.ids[0])!.rect).toEqual(f.i.rect)

  const two = text(all, 'Box two')
  const lessBox = { ...edits, removed: { 0: two.ids } }
  const boxed = await engine.items(id, 0, lessBox, DEFAULT_SETTINGS)
  const up = text(boxed, 'Box three').rect.top - text(all, 'Box three').rect.top
  expect(text(boxed, 'Box three').rect.top).toBeCloseTo(two.rect.top, 0)
  expect(text(boxed, 'Box one').rect.top).toBeCloseTo(text(all, 'Box one').rect.top, 0)
  expect(text(boxed, 'Last on page').rect.top - text(all, 'Last on page').rect.top).toBeCloseTo(up, 0)
  const now = boxed.find((i) => i.ids[0] === panel.i.ids[0])!.rect
  expect(panel.tall - (now.top - now.bottom)).toBeCloseTo(up, 0)

  const bigger = { ...edits, formats: { 0: { [text(all, 'Box one').ids[0]]: { ...PLAIN, size: 1.4 } } } }
  const grown = (await engine.items(id, 0, bigger, DEFAULT_SETTINGS)).find((i) => i.ids[0] === panel.i.ids[0])!.rect
  expect(grown.top - grown.bottom).toBeGreaterThan(panel.tall + 10)

  const view = async (e: typeof edits, settings = DEFAULT_SETTINGS) => (await engine.page(id, 0, 480, e, settings)).image
  const colour = { ...DEFAULT_SETTINGS, blackAndWhite: false }
  await savePng('framed', [await view(edits), await view(noPhoto), await view(lessBox), await view(bigger), await view(lessBox, colour),
    await view({ ...lessBox, pageInk: { 0: 'invert' as const } })], 3)
})
