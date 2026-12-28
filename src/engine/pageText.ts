import { displayMatrix } from '../core/layout'
import type { Line, Word } from '../core/textFlow'
import { visualOrder } from '../core/textFlow'
import { height, multiply, transformRect, union, type Rect } from './geometry'
import type { PdfPage } from './pdfium'

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/u
const FIXED_WIDTH = 1

interface Char { text: string; rect: Rect; baseline: number; size: number }

/** Reads every letter of a page with its position, grouped by the text object it belongs to. */
function readChars(page: PdfPage): { char: Char | null; object: number; mono: boolean }[] {
  const { api } = page.lib
  const matrix = displayMatrix(page.box, page.rotation)
  const text = api.FPDFText_LoadPage(page.handle)
  if (!text) return []
  try {
    return page.lib.scratch(64, (p) => Array.from({ length: Math.max(0, api.FPDFText_CountChars(text)) }, (_, i) => {
      const object = api.FPDFText_GetTextObject(text, i)
      const code = api.FPDFText_GetUnicode(text, i)
      const letter = code > 32 && code !== 0xa0 ? String.fromCodePoint(code) : ''
      if (!letter) return { char: null, object, mono: false }
      const doubles = (n: number): number[] => Array.from(new Float64Array(page.lib.heap.buffer, p, n))
      api.FPDFText_GetCharBox(text, i, p, p + 8, p + 16, p + 24)
      const [left, right, bottom, top] = doubles(4)
      let rect: Rect = { left, right, bottom, top }
      if (api.FPDFText_GetLooseCharBox(text, i, p)) {
        const [l, , r] = page.lib.floats(p, 4)
        // The loose box is as wide as the letter's own space, which keeps thin letters and marks whole.
        rect = { ...rect, left: Math.min(left, l), right: Math.max(right, r) }
      }
      api.FPDFText_GetCharOrigin(text, i, p, p + 8)
      const [x, y] = doubles(2)
      const [, , , , , originY] = multiply([1, 0, 0, 1, x, y], matrix)
      api.FPDFText_GetFontInfo(text, i, 0, 0, p)
      const mono = (page.lib.uints(p, 1)[0] & FIXED_WIDTH) !== 0
      return { char: { text: letter, rect: transformRect(rect, matrix), baseline: originY, size: api.FPDFText_GetFontSize(text, i) }, object, mono }
    }))
  } finally {
    api.FPDFText_ClosePage(text)
  }
}

export interface BlockText { lines: Line[]; rtl: boolean; /** Fixed-width text, such as code. */ mono: boolean }

export class PageText {
  private readonly chars
  constructor(page: PdfPage) {
    this.chars = readChars(page)
  }

  /** Text of the given objects, for labels. */
  snippet(objects: Set<number>, limit = 60): string {
    let result = ''
    for (const { char, object } of this.chars) {
      // Spaces between words are often not stored in the file, so they belong to no object.
      if (!char) { if (result && !result.endsWith(' ')) result += ' '; continue }
      if (!objects.has(object)) continue
      result += char.text
      if (result.length > limit * 2) break
    }
    const clean = result.replace(/\s+/g, ' ').trim()
    return clean.length > limit ? `${clean.slice(0, limit).trimEnd()}…` : clean
  }

  /** Splits the given objects into lines and words, or returns null when there is no readable text. */
  block(objects: Set<number>): BlockText | null {
    const words: { chars: Char[]; rect: Rect; baseline: number; text: string }[] = []
    let current: Char[] = []
    let mono = 0, letters = 0
    const finish = (): void => {
      if (!current.length) return
      // A small raised number, such as a footnote mark, must not move the word's baseline.
      const largest = current.reduce((a, b) => (b.size > a.size ? b : a))
      words.push({ chars: current, rect: current.map((c) => c.rect).reduce(union), baseline: largest.baseline, text: current.map((c) => c.text).join('') })
      current = []
    }
    for (const entry of this.chars) {
      if (!entry.char || !objects.has(entry.object)) { finish(); continue }
      const last = current[current.length - 1]
      const tall = Math.max(height(entry.char.rect), 6)
      if (last && Math.abs(last.baseline - entry.char.baseline) > tall * 0.9) finish()
      current.push(entry.char)
      letters++
      if (entry.mono) mono++
    }
    finish()
    if (!words.length) return null

    const all = words.map((w) => w.text).join('')
    const rtl = (all.match(new RegExp(RTL, 'gu'))?.length ?? 0) > all.length * 0.4
    const rows: { baseline: number; rect: Rect; words: typeof words }[] = []
    for (const word of words.toSorted((a, b) => b.baseline - a.baseline)) {
      const row = rows.find((r) => Math.min(r.rect.top, word.rect.top) - Math.max(r.rect.bottom, word.rect.bottom) > Math.min(height(r.rect), height(word.rect)) * 0.5)
      if (row) { row.words.push(word); row.rect = union(row.rect, word.rect) }
      else rows.push({ baseline: word.baseline, rect: word.rect, words: [word] })
    }
    const lines = rows.map((row): Line => {
      const seen = row.words.toSorted((a, b) => a.rect.left - b.rect.left)
        .map((w): Word => ({ rect: w.rect, text: w.text, rtl: RTL.test(w.text) || (rtl && !/\p{L}/u.test(w.text)) }))
      // Turning paper order into reading order is the same step as the other way round.
      return { words: visualOrder(seen, rtl), rect: row.rect, baseline: row.baseline }
    })
    return { lines, rtl, mono: mono > letters * 0.7 }
  }
}
