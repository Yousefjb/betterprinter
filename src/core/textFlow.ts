import { union, width, type Matrix, type Rect } from '../engine/geometry'
import type { BlockFormat } from './format'

export interface Word { rect: Rect; text: string; rtl: boolean }
export interface Line { /** In reading order. */ words: Word[]; rect: Rect; baseline: number }
/** A piece of the page to draw somewhere else. */
export interface Slice { from: Rect; matrix: Matrix }
/** One line of the new text. Distances are measured down from the top of the block. */
export interface Row { top: number; bottom: number; slices: Slice[] }

/** Leaning of slanted letters: about 12 degrees. */
const SLANT = 0.21
const BULLET = /^([•◦▪‣·∙●○*\-–—]|\(?[\d٠-٩]{1,3}[.)\]]|\[[\d٠-٩]{1,3}\])$/

const median = (values: number[], fallback: number): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[sorted.length >> 1] : fallback
}
const near = (values: number[], tolerance: number): boolean => Math.max(...values) - Math.min(...values) <= tolerance

/** Splits lines into paragraphs. A line ends one when the next word would still have fitted on it. */
export function paragraphs(lines: Line[], rtl: boolean, space: number): Line[][] {
  const start = (l: Line): number => (rtl ? -l.rect.right : l.rect.left)
  const edge = Math.max(...lines.map((l) => (rtl ? -l.rect.left : l.rect.right)))
  const result: Line[][] = []
  lines.forEach((line, i) => {
    const last = lines[i - 1]
    const room = last && edge - (rtl ? -last.rect.left : last.rect.right)
    const fits = last && room > width(line.words[0].rect) + space * 1.5
    const bullet = last && BULLET.test(line.words[0].text) && start(line) <= start(result[result.length - 1][0]) + 2
    if (!last || fits || bullet) result.push([line])
    else result[result.length - 1].push(line)
  })
  return result
}

function detectAlign(lines: Line[], column: { left: number; right: number }, rtl: boolean): 'start' | 'center' | 'end' | 'justify' {
  const lefts = lines.map((l) => l.rect.left), rights = lines.map((l) => l.rect.right)
  const middles = lines.map((l) => (l.rect.left + l.rect.right) / 2)
  const starts = rtl ? rights : lefts, ends = rtl ? lefts : rights
  if (lines.length === 1) {
    const centred = Math.abs(middles[0] - (column.left + column.right) / 2) < 3
    const indented = Math.abs(starts[0] - (rtl ? column.right : column.left)) > 12
    return centred && indented ? 'center' : 'start'
  }
  if (near(starts.slice(1), 2)) return lines.length > 2 && near(ends.slice(0, -1), 1.5) ? 'justify' : 'start'
  if (near(middles, 3)) return 'center'
  return near(ends, 2) ? 'end' : 'start'
}

/** Puts the words of one line in the order they appear on paper, from left to right. */
export function visualOrder(words: Word[], rtl: boolean): Word[] {
  // English words inside an Arabic line stay left to right among themselves, and the other way round.
  const runs: Word[][] = []
  for (const word of words) {
    const last = runs[runs.length - 1]
    if (last && last[0].rtl === word.rtl) last.push(word)
    else runs.push([word])
  }
  const ordered = runs.map((run) => (run[0].rtl ? run.toReversed() : run))
  return (rtl ? ordered.toReversed() : ordered).flat()
}

/** Lays a block out again. `column` is the width it may use, and `keepLines` keeps code and tables as they are. */
export function flowBlock(
  lines: Line[], column: { left: number; right: number }, rtl: boolean, keepLines: boolean, format: BlockFormat,
  /** How far an underline reaches below the last line. */
  below = 0
): Row[] {
  const block = lines.map((l) => l.rect).reduce(union)
  const gaps = lines.flatMap((l) => {
    const sorted = l.words.map((w) => w.rect).sort((a, b) => a.left - b.left)
    return sorted.slice(1).map((r, i) => r.left - sorted[i].right).filter((g) => g > 0.3)
  })
  const space = median(gaps, (block.top - block.bottom) / lines.length / 4)
  // Tables and code line up by position, so their lines are only scaled.
  const rigid = keepLines || lines.some((l) => maxGap(BULLET.test(l.words[0].text) ? { ...l, words: l.words.slice(1) } : l) > space * 4 + 6)
  const right = lines.length > 1 && !rigid ? Math.max(block.right, block.left + 40) : column.right
  const left = rtl && lines.length === 1 ? column.left : block.left
  const limits = rtl ? { left, right: block.right } : { left: block.left, right }

  const fitted = rigid ? Math.min(format.size, (rtl ? block.right - column.left : column.right - block.left) / width(block)) : format.size
  const scale = Math.max(0.1, fitted)
  const align = format.align ?? detectAlign(lines, column, rtl)
  const area = align === 'center' && lines.length === 1 ? column : limits
  const wrap = !rigid && (scale !== 1 || (format.align === 'justify' && detectAlign(lines, column, rtl) !== 'justify'))
  const slant = format.italic ? SLANT : 0

  // Each strip reaches halfway to its neighbours, so accents and tails are never cut off.
  const strip = lines.map((l, i) => ({
    top: i ? Math.max(l.rect.top, (lines[i - 1].rect.bottom + l.rect.top) / 2) : l.rect.top + 1,
    bottom: i < lines.length - 1 ? Math.min(l.rect.bottom, (l.rect.bottom + lines[i + 1].rect.top) / 2) : l.rect.bottom - 1 - below
  }))
  const pitches = lines.slice(1).map((l, i) => lines[i].baseline - l.baseline)
  const pitch = median(pitches, (block.top - block.bottom) * 1.25)
  const rise = (block.top - lines[0].baseline) * scale
  const drop = (lines[lines.length - 1].baseline - block.bottom) * scale

  const place = (from: Rect, baseline: number, x: number, y: number): Slice => ({
    // Moves the baseline to height -y below the block's top, scaled and slanted around it.
    from, matrix: [scale, 0, scale * slant, scale, x - scale * from.left - scale * slant * baseline, -y - scale * baseline]
  })
  const rows: Row[] = []
  const addRow = (y: number, slices: Slice[]): void => { rows.push({ top: y - rise, bottom: y + drop, slices }) }

  if (!wrap) {
    let y = rise
    lines.forEach((line, i) => {
      if (i) y += pitches[i - 1] * scale * format.line
      const w = width(line.rect) * scale
      const x = !format.align
        ? (rtl ? block.right - (block.right - line.rect.right) * scale - w : block.left + (line.rect.left - block.left) * scale)
        : alignedLeft(align, area, w, rtl)
      addRow(y, [place({ left: line.rect.left - 0.6, right: line.rect.right + 0.6, ...strip[i] }, line.baseline, x - 0.6 * scale, y)])
    })
    return rows
  }

  let y = rise
  let first = true
  const all = paragraphs(lines, rtl, space)
  all.forEach((paragraph, p) => {
    const start = (l: Line): number => (rtl ? block.right - l.rect.right : l.rect.left - block.left)
    const flush = align === 'start' || align === 'justify'
    const [mark, afterMark] = paragraph[0].words
    // Distance from the start of a bullet or footnote number to the start of its text.
    const hang = flush && afterMark && BULLET.test(mark.text) ? Math.abs(rtl ? mark.rect.right - afterMark.rect.right : afterMark.rect.left - mark.rect.left) : 0
    const indents = !flush ? [0, 0] : hang ? [start(paragraph[0]), start(paragraph[0]) + hang * scale] : [start(paragraph[0]), start(paragraph[1] ?? paragraph[0])]
    const queue = paragraph.flatMap((l) => l.words.map((word) => ({ word, line: lines.indexOf(l) })))
    for (let n = 0; queue.length; n++) {
      const indent = Math.min(indents[n ? 1 : 0], width(block) / 2)
      const room = area.right - area.left - indent
      const row = [queue.shift() as (typeof queue)[number]]
      let used = width(row[0].word.rect) * scale
      while (queue.length) {
        const [next, last] = [queue[0], row[row.length - 1]]
        const tab = hang && last.word === mark ? hang - width(mark.rect) : null
        const step = (tab ?? (next.line === last.line ? naturalGap(last.word, next.word, space) ?? space : space)) * scale + width(next.word.rect) * scale
        if (used + step > room + 0.1) break
        used += step
        row.push(next)
        queue.shift()
      }
      if (!first) {
        // The space between two paragraphs is kept in proportion.
        const extra = n === 0 && p > 0 ? pitches[lines.indexOf(paragraph[0]) - 1] : pitch
        y += extra * scale * format.line
      }
      first = false
      const spread = align === 'justify' && queue.length && row.length > 1 ? (room - used) / (row.length - 1) : 0
      const box = rtl ? { left: area.left, right: area.right - indent } : { left: area.left + indent, right: area.right }
      let x = alignedLeft(spread ? 'start' : align, box, used + spread * (row.length - 1), rtl)
      const origin = new Map(row.map((r) => [r.word, r.line]))
      // Neighbours that stay neighbours move together, which keeps their exact spacing and draws faster.
      const runs: { left: number; right: number; line: number; last: Word }[] = []
      for (const word of visualOrder(row.map((r) => r.word), rtl)) {
        const line = origin.get(word) as number
        const run = runs[runs.length - 1]
        if (run && run.line === line && !spread && naturalGap(run.last, word, space) !== null && run.last.rect.right <= word.rect.left) {
          run.right = word.rect.right
          run.last = word
        } else runs.push({ left: word.rect.left, right: word.rect.right, line, last: word })
      }
      const pad = Math.min(0.8, space / 3)
      const slices = runs.map(({ left: from, right: to, line, last }, r) => {
        const slice = place({ left: from - pad, right: to + pad, ...strip[line] }, lines[line].baseline, x - pad * scale, y)
        const besideMark = hang > 0 && n === 0 && (last === mark || (rtl && runs[r + 1]?.last === mark))
        x += (to - from) * scale + (besideMark ? hang - width(mark.rect) : space) * scale + (besideMark ? 0 : spread)
        return slice
      })
      addRow(y, slices)
    }
  })
  return rows
}

/** Space between two words that already stand side by side, or null when it is unusual, as in stretched lines. */
function naturalGap(a: Word, b: Word, space: number): number | null {
  const gap = Math.max(b.rect.left - a.rect.right, a.rect.left - b.rect.right)
  return gap > 0 && Math.abs(gap - space) <= space * 0.35 ? gap : null
}

function maxGap(line: Line): number {
  if (line.words.length < 2) return 0
  const sorted = line.words.map((w) => w.rect).sort((a, b) => a.left - b.left)
  return Math.max(...sorted.slice(1).map((r, i) => r.left - sorted[i].right))
}

function alignedLeft(align: BlockFormat['align'], area: { left: number; right: number }, w: number, rtl: boolean): number {
  if (align === 'center') return (area.left + area.right - w) / 2
  return (align === 'end') !== rtl ? area.right - w : area.left
}
