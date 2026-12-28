import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { crc32, deflateSync } from 'node:zlib'
import type { Bitmap } from '../src/engine/pdfium'

export const sample = async (name: string): Promise<Uint8Array> =>
  new Uint8Array(await readFile(new URL(`./samples/${name}.pdf`, import.meta.url)))

export const luminance = (b: Bitmap, i: number): number =>
  0.299 * b.data[i * 4] + 0.587 * b.data[i * 4 + 1] + 0.114 * b.data[i * 4 + 2]

/** Share of pixels whose brightness differs by more than `tolerance`. */
export function difference(a: Bitmap, b: Bitmap, tolerance = 24): number {
  if (a.width !== b.width || a.height !== b.height) return 1
  let changed = 0
  for (let i = 0; i < a.width * a.height; i++) if (Math.abs(luminance(a, i) - luminance(b, i)) > tolerance) changed++
  return changed / (a.width * a.height)
}

/** Share of the page's ink that would be used if printed in grey, from 0 to 1. */
export function inkUse(b: Bitmap): number {
  let ink = 0
  for (let i = 0; i < b.width * b.height; i++) ink += 255 - luminance(b, i)
  return ink / (255 * b.width * b.height)
}

/** Saves pictures side by side as one PNG in tests/output, for looking at by eye. */
export async function savePng(name: string, bitmaps: Bitmap[], columns = 3): Promise<void> {
  const gap = 8
  const w = Math.max(...bitmaps.map((b) => b.width)) + gap
  const h = Math.max(...bitmaps.map((b) => b.height)) + gap
  const cols = Math.min(columns, bitmaps.length)
  const width = w * cols + gap
  const height = h * Math.ceil(bitmaps.length / cols) + gap
  const raw = Buffer.alloc((width * 3 + 1) * height, 120)
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0
  bitmaps.forEach((b, n) => {
    const x0 = gap + (n % cols) * w
    const y0 = gap + Math.floor(n / cols) * h
    for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) {
      const to = (y0 + y) * (width * 3 + 1) + 1 + (x0 + x) * 3
      const from = (y * b.width + x) * 4
      raw[to] = b.data[from]; raw[to + 1] = b.data[from + 1]; raw[to + 2] = b.data[from + 2]
    }
  })
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2
  await mkdir('tests/output', { recursive: true })
  await writeFile(`tests/output/${name}.png`, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
  ]))
}
