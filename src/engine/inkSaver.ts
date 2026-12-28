import { displayMatrix } from '../core/layout'
import type { PageInk, PictureMode } from '../shared/types'
import { area, coverage, height, transformRect, width, type Rect } from './geometry'
import type { Color, PageObject, PdfPage } from './pdfium'
import { DARK, clearDarkBackground, dominantTone, findDarkPanels, invert, isDarkPanel, toGray, wholeBox, type Box, type Gray } from './pixels'

const CHECK_DPI = 96
const LIGHT = 150
const BLACK: Color = { r: 0, g: 0, b: 0, a: 255 }
const WHITE: Color = { r: 255, g: 255, b: 255, a: 255 }
const OUTLINE: Color = { r: 150, g: 150, b: 150, a: 255 }
const LINE: Color = { r: 90, g: 90, b: 90, a: 255 }
const INVISIBLE_TEXT = 3
/** Smaller filled shapes are bullets, icons and letters drawn as shapes. They cost little ink and carry meaning. */
const MIN_PANEL_AREA = 300
const MIN_PANEL_SIDE = 7
/** A dark shape up to this share of the page, with nothing drawn on it, is a logo or symbol and stays dark. */
const MAX_SYMBOL_SHARE = 0.02
/** Rectangles and rounded boxes have few segments. Logos and lettering have many. */
const SIMPLE_SHAPE_SEGMENTS = 24

const brightness = (c: Color): number => (c.r * 77 + c.g * 150 + c.b * 29) >> 8

/** Something drawn behind later objects. */
interface Backdrop { rect: Rect; kind: 'cleared' | 'light' | 'picture'; tone: number }

/** Converts between a page and a picture of it. */
class View {
  readonly gray: Gray
  private readonly matrix
  constructor(readonly page: PdfPage) {
    this.gray = toGray(page.renderAt(CHECK_DPI))
    this.matrix = displayMatrix(page.box, page.rotation)
  }
  box(rect: Rect): Box {
    const r = transformRect(rect, this.matrix)
    const sx = this.gray.width / this.page.width
    const sy = this.gray.height / this.page.height
    const clamp = (v: number, max: number): number => Math.min(max, Math.max(0, Math.round(v)))
    return {
      left: clamp(r.left * sx, this.gray.width), right: clamp(r.right * sx, this.gray.width),
      top: clamp((this.page.height - r.top) * sy, this.gray.height), bottom: clamp((this.page.height - r.bottom) * sy, this.gray.height)
    }
  }
}

export function coversPage(rect: Rect, page: PdfPage): boolean {
  return coverage(page.box, rect) > 0.85
}

/**
 * Turns dark areas white and text black by recolouring the page's own objects, so text stays sharp.
 * Returns false when the result lost something. The caller then uses `cleanPicture` on the page instead.
 * `objects` must sit directly on the page (see `ungroup`), in drawing order.
 */
export function recolour(page: PdfPage, objects: PageObject[], pictures: Record<string, PictureMode>): boolean {
  const { api } = page.lib
  const before = new View(page)
  const backdrops: Backdrop[] = []
  const behind = (rect: Rect): Backdrop | undefined => backdrops.findLast((b) => coverage(rect, b.rect) > 0.6)

  const pageArea = area(page.box)
  const isSymbol = (rect: Rect, index: number): boolean => area(rect) < pageArea * MAX_SYMBOL_SHARE
    && !objects.slice(index + 1).some((o) => o.kind !== 'form' && coverage(o.bounds, rect) > 0.6)

  for (const [index, object] of objects.entries()) {
    const rect = object.bounds
    if (object.kind === 'text') {
      if (api.FPDFTextObj_GetTextRenderMode(object.handle) === INVISIBLE_TEXT) continue
      if (behind(rect)?.kind === 'picture') continue // A caption on a photo needs its own colour.
      const alpha = page.fillOf(object)?.a ?? 255
      if (alpha > 0) page.setFill(object, BLACK)
      const stroke = page.strokeOf(object)
      if (stroke && stroke.a > 0) page.setStroke(object, BLACK)
    } else if (object.kind === 'path') {
      recolourShape(page, object, before, behind, backdrops, () => isSymbol(rect, index))
    } else if (object.kind === 'shading') {
      const tone = dominantTone(before.gray, before.box(rect))
      if (tone.level >= DARK) continue
      page.remove(object)
      backdrops.push({ rect, kind: 'cleared', tone: tone.level })
    } else if (object.kind === 'image') {
      const result = recolourPicture(page, object, pictures[object.id] ?? 'auto')
      if (result === 'failed') return false
      backdrops.push({ rect, kind: result.cleared ? 'cleared' : 'picture', tone: result.tone })
    }
  }
  page.commit()
  return keepsContent(before, new View(page).gray, backdrops)
}

function recolourShape(
  page: PdfPage, object: PageObject, before: View, behind: (r: Rect) => Backdrop | undefined, backdrops: Backdrop[],
  isSymbol: () => boolean
): void {
  const { api } = page.lib
  const rect = object.bounds
  const { filled, stroked } = page.drawMode(object)
  const back = behind(rect)
  const fill = filled ? page.fillOf(object) : null
  const isPanel = area(rect) >= MIN_PANEL_AREA && Math.min(width(rect), height(rect)) >= MIN_PANEL_SIDE

  let tone = fill ? brightness(fill) : 0
  let isBackground = fill !== null && fill.a > 0 && isPanel && fillsItsArea(page, object, before, tone)
  if (fill && isPanel && tone === 255) {
    // PDFium reports gradients and patterns as plain white, so look at what is really drawn.
    // White lettering on a dark box looks the same from here, but its box has been cleared already.
    const drawn = dominantTone(before.gray, before.box(rect)).level
    if (drawn < DARK && back?.kind !== 'cleared' && fillsItsArea(page, object, before, drawn)) {
      tone = drawn
      isBackground = true
    }
  }

  if (fill && isBackground) {
    if (tone >= DARK || fill.a < 90) {
      backdrops.push({ rect, kind: 'light', tone })
      return
    }
    if (back?.kind !== 'cleared' && isSymbol()) return
    page.setFill(object, WHITE)
    if (!coversPage(rect, page)) {
      const scale = Math.max(1e-6, Math.hypot(...(page.matrixOf(object.handle).slice(0, 2) as [number, number])))
      const mode = page.lib.scratch(8, (p) => { api.FPDFPath_GetDrawMode(object.handle, p, p + 4); return page.lib.uints(p, 1)[0] })
      page.setStroke(object, OUTLINE)
      api.FPDFPageObj_SetStrokeWidth(object.handle, 0.6 / scale)
      api.FPDFPath_SetDrawMode(object.handle, mode, true)
    }
    backdrops.push({ rect, kind: 'cleared', tone })
    return
  }
  if (back?.kind !== 'cleared') return
  // Light icons and lines were drawn for a dark background that is now white.
  if (fill && brightness(fill) > LIGHT) page.setFill(object, LINE)
  const stroke = stroked ? page.strokeOf(object) : null
  if (stroke && brightness(stroke) > LIGHT) page.setStroke(object, LINE)
}

/** False for lettering and logos, which are mostly gaps and must not be treated as a background. */
function fillsItsArea(page: PdfPage, object: PageObject, view: View, tone: number): boolean {
  if (page.lib.api.FPDFPath_CountSegments(object.handle) <= SIMPLE_SHAPE_SEGMENTS) return true
  const { gray } = view
  const box = view.box(object.bounds)
  let same = 0, total = 0
  for (let y = box.top; y < box.bottom; y++) for (let x = box.left; x < box.right; x++) {
    total++
    if (Math.abs(gray.data[y * gray.width + x] - tone) < 25) same++
  }
  return same > total * 0.6
}

/** Pixels of a picture as stored in the file, or null when PDFium cannot give them. */
function readPicture(page: PdfPage, object: PageObject): Gray | null {
  const { api } = page.lib
  let bitmap = api.FPDFImageObj_GetBitmap(object.handle)
  if (!bitmap) bitmap = api.FPDFImageObj_GetRenderedBitmap(page.doc.handle, page.handle, object.handle)
  if (!bitmap) return null
  try {
    const w = api.FPDFBitmap_GetWidth(bitmap), h = api.FPDFBitmap_GetHeight(bitmap)
    const stride = api.FPDFBitmap_GetStride(bitmap), pointer = api.FPDFBitmap_GetBuffer(bitmap)
    const bytes = [0, 1, 3, 4, 4, 4][api.FPDFBitmap_GetFormat(bitmap)] ?? 0
    if (!bytes || !w || !h) return null
    const heap = page.lib.heap
    const data = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = pointer + y * stride + x * bytes
      data[y * w + x] = bytes === 1 ? heap[p] : (heap[p + 2] * 77 + heap[p + 1] * 150 + heap[p] * 29) >> 8
    }
    return { width: w, height: h, data }
  } finally {
    api.FPDFBitmap_Destroy(bitmap)
  }
}

export function writePicture(page: PdfPage, object: number, g: Gray): boolean {
  const { api } = page.lib
  // PDFium needs each row to be a multiple of 4 bytes long.
  const stride = (g.width + 3) & ~3
  return page.lib.scratch(stride * g.height, (pointer) => {
    for (let y = 0; y < g.height; y++) page.lib.heap.set(g.data.subarray(y * g.width, (y + 1) * g.width), pointer + y * stride)
    const bitmap = api.FPDFBitmap_CreateEx(g.width, g.height, 1, pointer, stride)
    const pageList = page.lib.malloc(4)
    new Uint32Array(page.lib.heap.buffer, pageList, 1)[0] = page.handle
    const done = api.FPDFImageObj_SetBitmap(pageList, 1, object, bitmap)
    page.lib.free(pageList)
    api.FPDFBitmap_Destroy(bitmap)
    return done
  })
}

function recolourPicture(page: PdfPage, object: PageObject, mode: PictureMode): { cleared: boolean; tone: number } | 'failed' {
  if (mode === 'keep') return { cleared: false, tone: 255 }
  const g = readPicture(page, object)
  if (!g) return mode === 'invert' ? 'failed' : { cleared: false, tone: 255 }
  const tone = dominantTone(g)
  if (mode === 'auto' && !isDarkPanel(tone)) {
    // A scanned page is one light picture that may contain dark code blocks.
    if (!coversPage(object.bounds, page)) return { cleared: false, tone: tone.level }
    const panels = findDarkPanels(g)
    if (!panels.length) return { cleared: false, tone: tone.level }
    for (const { box, background } of panels) clearPanel(g, box, background)
  } else if (isDarkPanel(tone)) {
    clearDarkBackground(g, wholeBox(g), tone.level)
  } else {
    invert(g)
  }
  return writePicture(page, object.handle, g) ? { cleared: isDarkPanel(tone), tone: tone.level } : 'failed'
}

function clearPanel(g: Gray, box: Box, background: number): void {
  clearDarkBackground(g, box, background)
  if (box.left === 0 && box.top === 0 && box.right === g.width && box.bottom === g.height) return
  const line = Math.max(1, Math.round(g.width / 900))
  for (let y = box.top; y < box.bottom; y++) for (let x = box.left; x < box.right; x++) {
    if (x - box.left < line || box.right - 1 - x < line || y - box.top < line || box.bottom - 1 - y < line) g.data[y * g.width + x] = 150
  }
}

/** The image method: cleans a picture of the whole page. Used when recolouring objects is not enough. */
export function cleanPicture(g: Gray, mode: PageInk): void {
  const tone = dominantTone(g)
  if (isDarkPanel(tone)) clearDarkBackground(g, wholeBox(g), tone.level)
  else if (mode === 'invert') invert(g)
  else for (const { box, background } of findDarkPanels(g)) clearPanel(g, box, background)
}

/**
 * Checks that everything that stood out before still shows as ink. Text left white on a cleared
 * background would vanish on paper, which is the one mistake this must never let through.
 */
function keepsContent(before: View, after: Gray, backdrops: Backdrop[]): boolean {
  const g = before.gray
  const background = new Uint8Array(g.data.length).fill(255)
  const skip = new Uint8Array(g.data.length)
  for (const { rect, kind, tone } of backdrops) {
    const b = before.box(rect)
    for (let y = b.top; y < b.bottom; y++) {
      background.fill(kind === 'light' ? 255 : tone, y * g.width + b.left, y * g.width + b.right)
      skip.fill(kind === 'picture' ? 1 : 0, y * g.width + b.left, y * g.width + b.right)
    }
  }
  // The rim of a dark area blends into the paper and is not content.
  const rim = 2
  for (const { rect, kind } of backdrops) {
    if (kind === 'light') continue
    const b = before.box(rect)
    for (let y = Math.max(0, b.top - rim); y < Math.min(g.height, b.bottom + rim); y++) {
      const from = Math.max(0, b.left - rim), to = Math.min(g.width, b.right + rim)
      if (y < b.top + rim || y >= b.bottom - rim) skip.fill(1, y * g.width + from, y * g.width + to)
      else {
        skip.fill(1, y * g.width + from, y * g.width + Math.min(to, b.left + rim))
        skip.fill(1, y * g.width + Math.max(from, b.right - rim), y * g.width + to)
      }
    }
  }
  let expected = 0, missing = 0
  for (let y = 1; y < g.height - 1; y++) for (let x = 1; x < g.width - 1; x++) {
    const i = y * g.width + x
    if (skip[i] || Math.abs(g.data[i] - background[i]) < 100) continue
    expected++
    let darkest = 255
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) darkest = Math.min(darkest, after.data[i + dy * g.width + dx])
    if (darkest > 215) missing++
  }
  return missing <= Math.max(12, expected * 0.02)
}
