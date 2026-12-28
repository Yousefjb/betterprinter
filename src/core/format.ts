/** Changes to how a block of text looks. The words themselves are never changed. */
export interface BlockFormat {
  /** 1 is the original size. */
  size: number
  /** null keeps the original look, word by word. */
  bold: boolean | null
  italic: boolean | null
  align: 'start' | 'center' | 'end' | 'justify' | null
  /** Distance between lines. 1 is the original. */
  line: number
  /** Extra space above the block, in points. Can be negative. */
  above: number
}

export const PLAIN: BlockFormat = { size: 1, bold: null, italic: null, align: null, line: 1, above: 0 }
export const isPlain = (f: BlockFormat): boolean => (Object.keys(PLAIN) as (keyof BlockFormat)[]).every((k) => f[k] === PLAIN[k])

export const SIZE_LIMITS = { min: 0.5, max: 2.5 }
export const LINE_LIMITS = { min: 0.7, max: 2 }

/** Edits of a book made from a web page. The page is laid out again after each one. */
export interface WebEdits {
  /** Size of all text. 1 is normal. */
  textSize: number
  removed: string[]
  formats: Record<string, BlockFormat>
}

export const NO_WEB_EDITS: WebEdits = { textSize: 1, removed: [], formats: {} }
