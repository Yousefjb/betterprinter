import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, expect, test } from 'vitest'
import { BookEngine } from '../src/engine/book'
import { inkBounds } from '../src/engine/compose'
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
  const pages = async (reverseBacks: boolean, flipBacks: boolean) => {
    const file = join(folder, `${reverseBacks}-${flipBacks}.pdf`)
    await engine.write(id, noEdits(10), DEFAULT_SETTINGS, [0, 1, 2], 'back', { ...UNTESTED_PROFILE, reverseBacks, flipBacks }, file)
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

test('deleted and reordered pages', async () => {
  const { id } = await engine.open(path('english'))
  const file = join(folder, 'order.pdf')
  await engine.write(id, { ...noEdits(10), order: [4, 0, 9] }, DEFAULT_SETTINGS, [0], 'front', UNTESTED_PROFILE, file)
  expect((await read(file)).withPage(0, (p) => p.textOf())).toContain('Chapter 5')
})

test('a paragraph is one item', async () => {
  const { id } = await engine.open(path('english'))
  const text = engine.items(id, 0).filter((i) => i.kind === 'text')
  // Heading, two paragraphs, page number.
  expect(text).toHaveLength(4)
})

test('test sheets show an arrow and the sheet number on both sides', async () => {
  const views = []
  for (const face of ['front', 'back'] as const) {
    const file = join(folder, `${face}.pdf`)
    await engine.writeTest(face, file)
    const doc = await read(file)
    expect(doc.pageCount).toBe(2)
    expect(doc.withPage(1, (p) => p.textOf())).toContain(face === 'front' ? 'FRONT 2' : 'BACK 2')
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
