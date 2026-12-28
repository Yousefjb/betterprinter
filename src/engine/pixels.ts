/** Brightness-only pictures and the rules that turn dark areas white. */
import type { Bitmap } from './pdfium'

export interface Gray { width: number; height: number; /** One byte per pixel: 0 is black, 255 is white. */ data: Uint8Array }
export interface Box { left: number; top: number; right: number; bottom: number }

export function toGray(b: Bitmap): Gray {
  const data = new Uint8Array(b.width * b.height)
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = (b.data[p] * 77 + b.data[p + 1] * 150 + b.data[p + 2] * 29) >> 8
  }
  return { width: b.width, height: b.height, data }
}

export const wholeBox = (g: Gray): Box => ({ left: 0, top: 0, right: g.width, bottom: g.height })

export interface Tone {
  /** Most common brightness. */
  level: number
  /** Share of pixels close to it. A flat background scores high, a photo scores low. */
  share: number
}

const FLAT = 14

export function dominantTone(g: Gray, box = wholeBox(g)): Tone {
  const counts = new Uint32Array(256)
  let total = 0
  for (let y = box.top; y < box.bottom; y++) for (let x = box.left; x < box.right; x++) {
    counts[g.data[y * g.width + x]]++
    total++
  }
  if (!total) return { level: 255, share: 0 }
  let level = 0, best = -1
  for (let v = 0; v < 256; v++) {
    let sum = 0
    for (let k = Math.max(0, v - FLAT); k <= Math.min(255, v + FLAT); k++) sum += counts[k]
    if (sum > best) { best = sum; level = v }
  }
  // Use the average of the winning range, so the level sits in its middle.
  let weighted = 0, count = 0
  for (let k = Math.max(0, level - FLAT); k <= Math.min(255, level + FLAT); k++) { weighted += k * counts[k]; count += counts[k] }
  return { level: count ? Math.round(weighted / count) : level, share: best / total }
}

export const DARK = 110

/** Flat and dark: a code block, terminal screenshot or dark page. Photos are not flat. */
export const isDarkPanel = (tone: Tone): boolean => tone.level < DARK && tone.share >= 0.5

/**
 * Makes a dark background white and whatever stands out from it black. Working from the distance to
 * the background keeps every text colour readable, which simply inverting the picture would not.
 */
export function clearDarkBackground(g: Gray, box: Box, background: number): void {
  const reach = Math.max(60, (255 - background) * 0.55)
  for (let y = box.top; y < box.bottom; y++) for (let x = box.left; x < box.right; x++) {
    const i = y * g.width + x
    const distance = Math.max(0, Math.abs(g.data[i] - background) - 8)
    g.data[i] = 255 - Math.min(255, Math.round((distance / reach) * 255))
  }
}

export function invert(g: Gray): void {
  for (let i = 0; i < g.data.length; i++) g.data[i] = 255 - g.data[i]
}

/** Finds flat dark rectangles in a scanned or rendered page. Irregular dark areas are left alone, as they are usually photos. */
export function findDarkPanels(g: Gray): { box: Box; background: number }[] {
  const tile = Math.max(6, Math.round(g.width / 110))
  const cols = Math.ceil(g.width / tile)
  const rows = Math.ceil(g.height / tile)
  const dark = new Uint8Array(cols * rows)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let count = 0, total = 0
    for (let y = r * tile; y < Math.min(g.height, (r + 1) * tile); y += 2) for (let x = c * tile; x < Math.min(g.width, (c + 1) * tile); x += 2) {
      total++
      if (g.data[y * g.width + x] < DARK) count++
    }
    if (count > total * 0.5) dark[r * cols + c] = 1
  }

  const found: { box: Box; background: number }[] = []
  const seen = new Uint8Array(dark.length)
  for (let start = 0; start < dark.length; start++) {
    if (!dark[start] || seen[start]) continue
    const queue = [start]
    seen[start] = 1
    let left = cols, right = 0, top = rows, bottom = 0, size = 0
    while (queue.length) {
      const at = queue.pop() as number
      const c = at % cols, r = (at - c) / cols
      size++
      left = Math.min(left, c); right = Math.max(right, c + 1); top = Math.min(top, r); bottom = Math.max(bottom, r + 1)
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = c + dc, nr = r + dr
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue
        const n = nr * cols + nc
        if (dark[n] && !seen[n]) { seen[n] = 1; queue.push(n) }
      }
    }
    const w = right - left, h = bottom - top
    if (w < 6 || h < 2 || size < w * h * 0.7) continue
    const box = refine(g, { left: left * tile, top: top * tile, right: Math.min(g.width, right * tile), bottom: Math.min(g.height, bottom * tile) }, tile)
    const tone = dominantTone(g, box)
    if (isDarkPanel(tone)) found.push({ box, background: tone.level })
  }
  return found
}

/** Moves each edge to where the dark area really ends: inwards off the white paper, or outwards over a dark rim. */
function refine(g: Gray, box: Box, reach: number): Box {
  const mostlyDark = (vertical: boolean, at: number): boolean => {
    const [from, to] = vertical ? [box.top, box.bottom] : [box.left, box.right]
    let count = 0, total = 0
    for (let i = from; i < to; i += 2) {
      total++
      if ((vertical ? g.data[i * g.width + at] : g.data[at * g.width + i]) < 150) count++
    }
    return count > total * 0.4
  }
  const grow = (vertical: boolean, edge: number, step: 1 | -1, limit: number): number => {
    let at = edge
    // White paper inside the box would turn black, so step back onto the dark area first.
    for (let n = 0; n < reach && !mostlyDark(vertical, step === 1 ? at - 1 : at); n++) at -= step
    if (at !== edge) return at
    // `edge` is exclusive when moving forward, so the first new line is the edge itself.
    for (let n = 0; n < reach * 1.5; n++) {
      const line = step === 1 ? at : at - 1
      if (line < 0 || line >= limit || !mostlyDark(vertical, line)) break
      at += step
    }
    return at
  }
  return {
    left: grow(true, box.left, -1, g.width), right: grow(true, box.right, 1, g.width),
    top: grow(false, box.top, -1, g.height), bottom: grow(false, box.bottom, 1, g.height)
  }
}
