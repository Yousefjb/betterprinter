import { beforeAll, expect, test } from 'vitest'
import { Pdfium, type Bitmap, type PdfDocument } from '../src/engine/pdfium'
import { findItems, preparePage } from '../src/engine/prepare'
import { noEdits, type BookEdits } from '../src/shared/types'
import type { PdfPage } from '../src/engine/pdfium'
import { difference, inkUse, luminance, sample, savePng } from './helpers'

const pageItems = (page: PdfPage) => findItems(page).items

let lib: Pdfium
beforeAll(async () => { lib = await Pdfium.load() })
const BW = { blackAndWhite: true, inkSaver: true }

async function run(name: string, page = 0, change: (doc: PdfDocument) => Partial<BookEdits> = () => ({})) {
  const doc = lib.open(await sample(name))
  const before = doc.withPage(page, (p) => p.renderAt(100))
  const prepared = await preparePage(lib, doc, page, { ...noEdits(doc.pageCount), ...change(doc) }, BW)
  // Reading the saved file back proves the changes really reach the printer.
  const after = lib.open(prepared.doc.save()).withPage(0, (p) => p.renderAt(100))
  await savePng(`ink-${name}-${page + 1}`, [before, after], 2)
  return { before, after, method: prepared.method, doc }
}

const share = (b: Bitmap, test: (l: number) => boolean) => {
  let n = 0
  for (let i = 0; i < b.width * b.height; i++) if (test(luminance(b, i))) n++
  return n / (b.width * b.height)
}

test('dark code block turns white with black text', async () => {
  const { before, after, method } = await run('code')
  expect(method).toBe('objects')
  expect(inkUse(after)).toBeLessThan(inkUse(before) * 0.5)
  expect(share(after, (l) => l < 90)).toBeGreaterThan(0.015)
})

test('fully dark page turns white', async () => {
  const { before, after, method } = await run('code', 1)
  expect(method).toBe('objects')
  expect(share(before, (l) => l < 60)).toBeGreaterThan(0.8)
  expect(share(after, (l) => l > 240)).toBeGreaterThan(0.85)
  expect(share(after, (l) => l < 90)).toBeGreaterThan(0.015)
})

test('dark screenshot is cleared and the photo is left alone', async () => {
  const { before, after, method, doc } = await run('images')
  expect(method).toBe('objects')
  const pictures = doc.withPage(0, (p) => pageItems(p).filter((i) => i.kind === 'image').map((i) => i.rect))
  expect(pictures).toHaveLength(2)
  const [photo, shot] = pictures.sort((a, b) => b.top - a.top)
  const crop = (b: Bitmap, r: typeof photo): Bitmap => {
    const s = 100 / 72, x = Math.ceil(r.left * s) + 2, y = Math.ceil(b.height - r.top * s) + 2
    const w = Math.floor((r.right - r.left) * s) - 4, h = Math.floor((r.top - r.bottom) * s) - 4
    const data = new Uint8Array(w * h * 4)
    for (let row = 0; row < h; row++) data.set(b.data.subarray(((y + row) * b.width + x) * 4, ((y + row) * b.width + x + w) * 4), row * w * 4)
    return { width: w, height: h, data }
  }
  expect(difference(crop(before, photo), crop(after, photo))).toBe(0)
  expect(share(crop(before, shot), (l) => l < 60)).toBeGreaterThan(0.8)
  expect(share(crop(after, shot), (l) => l > 235)).toBeGreaterThan(0.8)
  expect(share(crop(after, shot), (l) => l < 110)).toBeGreaterThan(0.01)
})

test('dark gradient turns white and its white text turns black', async () => {
  const { before, after, method } = await run('gradient')
  expect(method).toBe('objects')
  expect(inkUse(after)).toBeLessThan(inkUse(before) * 0.6)
  expect(share(after, (l) => l < 90)).toBeGreaterThan(0.01)
})

test('code block inside a scan is cleared', async () => {
  const { before, after, method } = await run('scanned')
  expect(method).toBe('objects')
  expect(inkUse(after)).toBeLessThan(inkUse(before) * 0.6)
})

test.each(['english', 'arabic'])('%s text pages do not change', async (name) => {
  const { before, after, method } = await run(name)
  expect(method).toBe('objects')
  expect(difference(before, after)).toBeLessThan(0.0005)
})

test('colour printing leaves the page as it is', async () => {
  const doc = lib.open(await sample('code'))
  const before = doc.withPage(0, (p) => p.renderAt(80))
  const { doc: out, method } = await preparePage(lib, doc, 0, noEdits(2), { blackAndWhite: false, inkSaver: true })
  expect(method).toBe('original')
  expect(difference(before, out.withPage(0, (p) => p.renderAt(80)))).toBe(0)
})

test('edits: remove a picture, remove all pictures, erase an area, crop', async () => {
  const doc = lib.open(await sample('images'))
  const items = doc.withPage(0, pageItems)
  const images = items.filter((i) => i.kind === 'image')
  const count = async (edits: Partial<BookEdits>, name = 'images') => {
    const out = (await preparePage(lib, name === 'images' ? doc : scan, 0, { ...noEdits(1), closeGaps: false, ...edits }, BW)).doc
    return lib.open(out.save()).withPage(0, (p) => ({ images: pageItems(p).filter((i) => i.kind === 'image').length, width: p.width, height: p.height, view: p.renderAt(72) }))
  }
  const scan = lib.open(await sample('scanned'))
  expect((await count({ removed: { 0: images[0].ids } })).images).toBe(1)
  expect((await count({ removeAllPictures: true })).images).toBe(0)
  expect((await count({ removeAllPictures: true, pictures: { 0: { [images[0].ids[0]]: 'keep' } } })).images).toBe(1)
  // Removing every picture from a scan would leave empty pages.
  expect((await count({ removeAllPictures: true }, 'scan')).images).toBe(1)
  const erased = await count({ erased: { 0: [{ left: 0, bottom: 0, right: 595, top: 842 }] } })
  expect(inkUse(erased.view)).toBe(0)
  const cropped = await count({ crop: { 0: { left: 50, bottom: 300, right: 450, top: 800 } } })
  expect([Math.round(cropped.width), Math.round(cropped.height)]).toEqual([400, 500])
})

test('text that would vanish sends the page to the image method', async () => {
  // White text on a kept photo-like picture is fine, but white text on nothing must never go unnoticed.
  const doc = lib.open(await sample('code'))
  doc.withPage(1, (p) => {
    // Make the dark page background half see-through, which the object method treats as light.
    for (const o of p.objects()) if (o.kind === 'path') p.setFill(o, { r: 0, g: 0, b: 0, a: 80 })
    p.commit()
  })
  const out = await preparePage(lib, doc, 1, noEdits(2), BW)
  expect(share(out.doc.withPage(0, (p) => p.renderAt(80)), (l) => l < 110)).toBeGreaterThan(0.01)
})

test('white lettering stored as one shape on a dark box turns dark', async () => {
  const doc = lib.create()
  doc.addPage(595, 842, (page) => {
    const { api } = lib
    const box = api.FPDFPageObj_CreateNewRect(100, 600, 220, 80)
    const letters = api.FPDFPageObj_CreateNewPath(110, 610)
    for (let i = 0; i < 10; i++) {
      const x = 110 + i * 20
      for (const [n, [dx, dy]] of [[0, 0], [6, 0], [6, 60], [0, 60]].entries()) (n ? api.FPDFPath_LineTo : api.FPDFPath_MoveTo)(letters, x + dx, 610 + dy)
      api.FPDFPath_Close(letters)
    }
    for (const [path, tone] of [[box, 60], [letters, 255]]) {
      api.FPDFPageObj_SetFillColor(path, tone, tone, tone, 255)
      api.FPDFPath_SetDrawMode(path, 1, false)
      api.FPDFPage_InsertObject(page.handle, path)
    }
  })
  const out = await preparePage(lib, lib.open(doc.save()), 0, noEdits(1), BW)
  expect(out.method).toBe('objects')
  const view = out.doc.withPage(0, (p) => p.render(595, 842))
  const at = (x: number, y: number) => luminance(view, (842 - y) * 595 + x)
  expect(at(113, 640)).toBeLessThan(120)
  expect(at(123, 640)).toBeGreaterThan(240)
})

test('logos stay solid while dark bars behind text are cleared', async () => {
  const doc = lib.create()
  doc.addPage(595, 842, (page) => {
    const { api } = lib
    const add = (path: number) => {
      api.FPDFPageObj_SetFillColor(path, 40, 40, 40, 255)
      api.FPDFPath_SetDrawMode(path, 1, false)
      api.FPDFPage_InsertObject(page.handle, path)
    }
    add(api.FPDFPageObj_CreateNewRect(60, 740, 40, 40)) // A plain square logo.
    // Lettering: ten bars with gaps, stored as one shape. A dot sits on top of it.
    const letters = api.FPDFPageObj_CreateNewPath(200, 700)
    for (let i = 0; i < 10; i++) {
      const x = 200 + i * 20
      for (const [n, [dx, dy]] of [[0, 0], [8, 0], [8, 60], [0, 60]].entries()) (n ? api.FPDFPath_LineTo : api.FPDFPath_MoveTo)(letters, x + dx, 700 + dy)
      api.FPDFPath_Close(letters)
    }
    add(letters)
    add(api.FPDFPageObj_CreateNewRect(290, 720, 4, 4))
    add(api.FPDFPageObj_CreateNewRect(60, 500, 475, 24)) // A table header.
    const text = api.FPDFPageObj_NewTextObj(doc.handle, 'Helvetica', 14)
    lib.scratch(20, (p) => { new Uint16Array(lib.heap.buffer, p, 6).set([...'Header'].map((c) => c.charCodeAt(0))); api.FPDFText_SetText(text, p) })
    api.FPDFPageObj_SetFillColor(text, 255, 255, 255, 255)
    api.FPDFPageObj_Transform(text, 1, 0, 0, 1, 70, 507)
    api.FPDFPage_InsertObject(page.handle, text)
  })
  const out = await preparePage(lib, lib.open(doc.save()), 0, noEdits(1), BW)
  expect(out.method).toBe('objects')
  const view = out.doc.withPage(0, (p) => p.render(595, 842))
  const at = (x: number, y: number) => luminance(view, (842 - y) * 595 + x)
  expect(at(80, 760)).toBeLessThan(60)
  expect(at(204, 730)).toBeLessThan(60)
  expect(at(400, 512)).toBeGreaterThan(240)
  await savePng('logos', [view])
})
