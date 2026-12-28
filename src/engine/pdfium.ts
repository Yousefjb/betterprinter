import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { IDENTITY, multiply, transformRect, type Matrix, type Rect } from './geometry'

export type ObjectKind = 'text' | 'path' | 'image' | 'shading' | 'form' | 'unknown'
const KINDS: ObjectKind[] = ['unknown', 'text', 'path', 'image', 'shading', 'form']

export interface Color { r: number; g: number; b: number; a: number }
export interface Bitmap { width: number; height: number; /** RGBA, 4 bytes per pixel. */ data: Uint8Array }

export class PasswordRequiredError extends Error {
  constructor() {
    super('This PDF needs a password.')
    this.name = 'PasswordRequiredError'
  }
}

/** One picture, text run, shape or group on a page. */
export interface PageObject {
  /** Position in the page's object tree, such as "4" or "7/2". Stable while the source file is unchanged. */
  id: string
  kind: ObjectKind
  bounds: Rect
  handle: number
  /** Group that holds this object, or 0 when the page itself does. */
  parent: number
}

const FPDF_ANNOT = 0x01
const FPDF_REVERSE_BYTE_ORDER = 0x10
const FPDF_ERR_PASSWORD = 4
const BGRA = 4

let shared: Promise<Pdfium> | undefined

export class Pdfium {
  private constructor(readonly api: WrappedPdfiumModule) {}

  static load(): Promise<Pdfium> {
    shared ??= (async () => {
      const file = await readFile(createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm'))
      const wasmBinary = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
      const api = await init({ wasmBinary })
      api.PDFiumExt_Init()
      return new Pdfium(api)
    })()
    return shared
  }

  get heap(): Uint8Array {
    return (this.api.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8
  }

  malloc(size: number): number {
    const pointer = this.api.pdfium.wasmExports.malloc(size)
    if (!pointer) throw new Error('Not enough memory to process this PDF.')
    return pointer
  }

  free(pointer: number): void {
    this.api.pdfium.wasmExports.free(pointer)
  }

  /** Lends a scratch buffer to `use` and always releases it. */
  scratch<T>(size: number, use: (pointer: number) => T): T {
    const pointer = this.malloc(size)
    try {
      this.heap.fill(0, pointer, pointer + size)
      return use(pointer)
    } finally {
      this.free(pointer)
    }
  }

  floats(pointer: number, count: number): number[] {
    return Array.from(new Float32Array(this.heap.buffer, pointer, count))
  }

  uints(pointer: number, count: number): number[] {
    return Array.from(new Uint32Array(this.heap.buffer, pointer, count))
  }

  open(bytes: Uint8Array, password = ''): PdfDocument {
    const pointer = this.malloc(bytes.length)
    this.heap.set(bytes, pointer)
    const handle = this.api.FPDF_LoadMemDocument(pointer, bytes.length, password)
    if (!handle) {
      this.free(pointer)
      if (this.api.FPDF_GetLastError() === FPDF_ERR_PASSWORD) throw new PasswordRequiredError()
      throw new Error('This file is not a readable PDF.')
    }
    return new PdfDocument(this, handle, pointer)
  }

  create(): PdfDocument {
    return new PdfDocument(this, this.api.FPDF_CreateNewDocument(), 0)
  }

  /** Runs `use` with a PDFium bitmap that holds `source`, or a white one of the given size. */
  withBitmap<T>(size: { width: number; height: number; data?: Uint8Array }, use: (bitmap: number, pointer: number) => T): T {
    const stride = size.width * 4
    const pointer = this.malloc(stride * size.height)
    try {
      if (size.data) this.heap.set(size.data, pointer)
      else this.heap.fill(255, pointer, pointer + stride * size.height)
      const bitmap = this.api.FPDFBitmap_CreateEx(size.width, size.height, BGRA, pointer, stride)
      try {
        return use(bitmap, pointer)
      } finally {
        this.api.FPDFBitmap_Destroy(bitmap)
      }
    } finally {
      this.free(pointer)
    }
  }
}

export class PdfDocument {
  constructor(readonly lib: Pdfium, readonly handle: number, private readonly source: number) {}

  get pageCount(): number {
    return this.lib.api.FPDF_GetPageCount(this.handle)
  }

  /** Opens page `index` (from 0), lends it to `use`, and closes it. */
  withPage<T>(index: number, use: (page: PdfPage) => T): T {
    const handle = this.lib.api.FPDF_LoadPage(this.handle, index)
    if (!handle) throw new Error(`Page ${index + 1} could not be read.`)
    try {
      return use(new PdfPage(this, handle))
    } finally {
      this.lib.api.FPDF_ClosePage(handle)
    }
  }

  addPage(width: number, height: number, use: (page: PdfPage) => void): void {
    const handle = this.lib.api.FPDFPage_New(this.handle, this.pageCount, width, height)
    try {
      const page = new PdfPage(this, handle)
      use(page)
      page.commit()
    } finally {
      this.lib.api.FPDF_ClosePage(handle)
    }
  }

  /** Copies pages (from 0) out of `source` to the end of this document. */
  importPages(source: PdfDocument, indices: number[]): void {
    this.lib.scratch(Math.max(4, indices.length * 4), (list) => {
      new Int32Array(this.lib.heap.buffer, list, indices.length).set(indices)
      if (!this.lib.api.FPDF_ImportPagesByIndex(this.handle, source.handle, list, indices.length, this.pageCount)) {
        throw new Error('Some pages could not be copied.')
      }
    })
  }

  save(): Uint8Array {
    const { api } = this.lib
    const writer = api.PDFiumExt_OpenFileWriter()
    try {
      api.PDFiumExt_SaveAsCopy(this.handle, writer)
      const size = api.PDFiumExt_GetFileWriterSize(writer)
      if (!size) throw new Error('The PDF could not be written.')
      return this.lib.scratch(size, (pointer) => {
        api.PDFiumExt_GetFileWriterData(writer, pointer, size)
        return this.lib.heap.slice(pointer, pointer + size)
      })
    } finally {
      api.PDFiumExt_CloseFileWriter(writer)
    }
  }

  close(): void {
    this.lib.api.FPDF_CloseDocument(this.handle)
    if (this.source) this.lib.free(this.source)
  }
}

export class PdfPage {
  readonly lib: Pdfium
  constructor(readonly doc: PdfDocument, readonly handle: number) {
    this.lib = doc.lib
  }

  /** Size as displayed, after any page rotation. */
  get width(): number { return this.lib.api.FPDF_GetPageWidthF(this.handle) }
  get height(): number { return this.lib.api.FPDF_GetPageHeightF(this.handle) }
  /** Clockwise quarter turns, from 0 to 3. */
  get rotation(): number { return this.lib.api.FPDFPage_GetRotation(this.handle) }

  /** Visible area in the page's own unrotated coordinates. */
  get box(): Rect {
    return this.lib.scratch(16, (p) => {
      if (!this.lib.api.FPDF_GetPageBoundingBox(this.handle, p)) {
        return { left: 0, bottom: 0, right: this.width, top: this.height }
      }
      const [left, top, right, bottom] = this.lib.floats(p, 4)
      return { left, top, right, bottom }
    })
  }

  render(width: number, height: number, flags = FPDF_ANNOT): Bitmap {
    return this.lib.withBitmap({ width, height }, (bitmap, pointer) => {
      this.lib.api.FPDF_RenderPageBitmap(bitmap, this.handle, 0, 0, width, height, 0, flags | FPDF_REVERSE_BYTE_ORDER)
      return { width, height, data: this.lib.heap.slice(pointer, pointer + width * height * 4) }
    })
  }

  renderAt(dpi: number): Bitmap {
    return this.render(Math.max(1, Math.round((this.width * dpi) / 72)), Math.max(1, Math.round((this.height * dpi) / 72)))
  }

  /** Every object in drawing order. Groups come just before their contents. */
  objects(): PageObject[] {
    const { api } = this.lib
    const found: PageObject[] = []
    const visit = (handle: number, id: string, parent: number, matrix: Matrix): void => {
      const kind = KINDS[api.FPDFPageObj_GetType(handle)] ?? 'unknown'
      const bounds = this.lib.scratch(16, (p) => {
        api.FPDFPageObj_GetBounds(handle, p, p + 4, p + 8, p + 12)
        const [left, bottom, right, top] = this.lib.floats(p, 4)
        return { left, bottom, right, top }
      })
      found.push({ id, kind, bounds: transformRect(bounds, matrix), handle, parent })
      if (kind !== 'form') return
      const inner = multiply(this.matrixOf(handle), matrix)
      const count = api.FPDFFormObj_CountObjects(handle)
      for (let i = 0; i < count; i++) visit(api.FPDFFormObj_GetObject(handle, i), `${id}/${i}`, handle, inner)
    }
    const count = api.FPDFPage_CountObjects(this.handle)
    for (let i = 0; i < count; i++) visit(api.FPDFPage_GetObject(this.handle, i), String(i), 0, IDENTITY)
    return found
  }

  matrixOf(object: number): Matrix {
    return this.lib.scratch(24, (p) => {
      this.lib.api.FPDFPageObj_GetMatrix(object, p)
      return this.lib.floats(p, 6) as Matrix
    })
  }

  private color(read: (p: number) => boolean): Color | null {
    return this.lib.scratch(16, (p) => {
      if (!read(p)) return null
      const [r, g, b, a] = this.lib.uints(p, 4)
      return { r, g, b, a }
    })
  }

  fillOf(object: PageObject): Color | null {
    if (object.kind !== 'text' && object.kind !== 'path') return null
    return this.color((p) => this.lib.api.FPDFPageObj_GetFillColor(object.handle, p, p + 4, p + 8, p + 12))
  }

  strokeOf(object: PageObject): Color | null {
    if (object.kind !== 'text' && object.kind !== 'path') return null
    return this.color((p) => this.lib.api.FPDFPageObj_GetStrokeColor(object.handle, p, p + 4, p + 8, p + 12))
  }

  setFill(object: PageObject, { r, g, b, a }: Color): void {
    this.lib.api.FPDFPageObj_SetFillColor(object.handle, r, g, b, a)
  }

  setStroke(object: PageObject, { r, g, b, a }: Color): void {
    this.lib.api.FPDFPageObj_SetStrokeColor(object.handle, r, g, b, a)
  }

  /** Whether a shape is filled and whether it has an outline. */
  drawMode(object: PageObject): { filled: boolean; stroked: boolean } {
    return this.lib.scratch(8, (p) => {
      this.lib.api.FPDFPath_GetDrawMode(object.handle, p, p + 4)
      const [fill, stroke] = this.lib.uints(p, 2)
      return { filled: fill !== 0, stroked: stroke !== 0 }
    })
  }

  textOf(): string {
    const { api } = this.lib
    const text = api.FPDFText_LoadPage(this.handle)
    if (!text) return ''
    try {
      const count = api.FPDFText_CountChars(text)
      if (count <= 0) return ''
      return this.lib.scratch((count + 1) * 2, (p) => {
        const written = api.FPDFText_GetText(text, 0, count, p)
        return new TextDecoder('utf-16le').decode(this.lib.heap.slice(p, p + Math.max(0, written - 1) * 2))
      })
    } finally {
      api.FPDFText_ClosePage(text)
    }
  }

  remove(object: PageObject): void {
    const { api } = this.lib
    const removed = object.parent
      ? api.FPDFFormObj_RemoveObject(object.parent, object.handle)
      : api.FPDFPage_RemoveObject(this.handle, object.handle)
    if (removed) api.FPDFPageObj_Destroy(object.handle)
  }

  /**
   * Moves everything inside groups onto the page itself, keeping its look and drawing order.
   * PDFium saves colour changes only for objects that sit directly on the page.
   */
  ungroup(): void {
    const { api } = this.lib
    for (let index = 0; index < api.FPDFPage_CountObjects(this.handle);) {
      const group = api.FPDFPage_GetObject(this.handle, index)
      if (KINDS[api.FPDFPageObj_GetType(group)] !== 'form') {
        index++
        continue
      }
      const matrix = this.matrixOf(group)
      const children = Array.from({ length: api.FPDFFormObj_CountObjects(group) }, (_, i) => api.FPDFFormObj_GetObject(group, i))
      children.forEach((child, i) => {
        api.FPDFFormObj_RemoveObject(group, child)
        api.FPDFPageObj_Transform(child, ...matrix)
        api.FPDFPageObj_TransformClipPath(child, ...matrix)
        api.FPDFPage_InsertObjectAtIndex(this.handle, child, index + i)
      })
      // Nested groups now sit at `index`, so the loop reaches them next.
      api.FPDFPage_RemoveObject(this.handle, group)
      api.FPDFPageObj_Destroy(group)
    }
  }

  /** Writes object changes back into the page. */
  commit(): void {
    if (!this.lib.api.FPDFPage_GenerateContent(this.handle)) throw new Error('The page changes could not be saved.')
  }
}
