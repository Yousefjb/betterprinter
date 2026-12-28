import { expect, test } from 'vitest'
import { Pdfium } from '../src/engine/pdfium'
import { difference, sample } from './helpers'

const RED = { r: 255, g: 0, b: 0, a: 255 }

const names = ['english', 'arabic', 'code', 'images', 'gradient', 'scanned']

test.each(names)('%s: rewriting a page keeps it looking the same', async (name) => {
  const lib = await Pdfium.load()
  const doc = lib.open(await sample(name))
  const before = Array.from({ length: doc.pageCount }, (_, i) => doc.withPage(i, (p) => p.renderAt(100)))
  for (let i = 0; i < doc.pageCount; i++) {
    doc.withPage(i, (page) => {
      for (const object of page.objects()) {
        // Setting a colour to itself forces PDFium to write the object out again. Shapes are left
        // alone because PDFium reports gradients as plain white, and setting that would erase them.
        const fill = object.kind === 'text' ? page.fillOf(object) : null
        if (fill) page.setFill(object, fill)
      }
      page.commit()
    })
  }
  const saved = lib.open(doc.save())
  const worst = Math.max(...before.map((b, i) => difference(b, saved.withPage(i, (p) => p.renderAt(100)))))
  expect(worst).toBeLessThan(0.001)
  saved.close()
  doc.close()
})

test.each(names)('%s: objects can leave a group, and colour changes are then saved', async (name) => {
  const lib = await Pdfium.load()
  const source = lib.open(await sample(name))
  const wrapped = lib.create()
  const copy = lib.api.FPDF_NewXObjectFromPage(wrapped.handle, source.handle, 0)
  wrapped.addPage(595, 842, (page) => {
    const group = lib.api.FPDF_NewFormObjectFromXObject(copy)
    lib.api.FPDFPageObj_Transform(group, 0.7, 0, 0, 0.7, 50, 60)
    lib.api.FPDFPage_InsertObject(page.handle, group)
  })
  const doc = lib.open(wrapped.save())
  const before = doc.withPage(0, (p) => p.renderAt(100))

  const recoloured = doc.withPage(0, (page) => {
    expect(page.objects()[0].kind).toBe('form')
    page.ungroup()
    expect(page.objects().some((o) => o.kind === 'form')).toBe(false)
    page.commit()
    expect(difference(before, page.renderAt(100))).toBeLessThan(0.0005)
    for (const o of page.objects()) if (o.kind === 'text') page.setFill(o, RED)
    page.commit()
    return page.renderAt(100)
  })
  const saved = lib.open(doc.save())
  expect(difference(recoloured, saved.withPage(0, (p) => p.renderAt(100)), 4)).toBe(0)
  if (name !== 'scanned') expect(difference(before, recoloured, 4)).toBeGreaterThan(0.005)
})
