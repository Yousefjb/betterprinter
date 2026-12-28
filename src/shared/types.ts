import type { BlankPlacement, Binding, Direction } from '../core/imposition'
import type { Margins } from '../core/layout'
import { NO_PAGE_NUMBERS, type PageNumbers } from '../core/pageNumbers'
import type { Rect } from '../engine/geometry'
import type { ObjectKind } from '../engine/pdfium'
import type { BlockFormat, WebEdits } from '../core/format'

/** What happens to one picture. "auto" inverts dark screenshots and keeps photos. */
export type PictureMode = 'auto' | 'keep' | 'invert' | 'remove'
/** What the ink saver does to one page. */
export type PageInk = 'auto' | 'off' | 'invert'

/** All changes to a book. The original PDF is never touched. Pages are numbered from 0 as in the original file. */
export interface BookEdits {
  /** Pages to print, in order. */
  order: number[]
  removed: Record<number, string[]>
  /** Areas to clear, in displayed page coordinates. */
  erased: Record<number, Rect[]>
  pictures: Record<number, Record<string, PictureMode>>
  pageInk: Record<number, PageInk>
  /** Part of each page to keep. */
  crop: Record<number, Rect>
  removeAllPictures: boolean
  /** New look of blocks on PDF pages, by page and by the first object of the block. */
  formats: Record<number, Record<string, BlockFormat>>
  /** Moves the rest of the page up when something is removed. */
  closeGaps: boolean
  /** Only for books made from a web page, which are laid out again instead. */
  web?: WebEdits
}

export interface BookSettings {
  binding: Binding
  direction: Direction
  blanks: BlankPlacement
  sheetsPerGroup: number | 'auto'
  margins: Margins
  trimMargins: boolean
  pageNumbers: PageNumbers
  /** Black and white printing. The ink saver only runs when this is on. */
  blackAndWhite: boolean
  inkSaver: boolean
}

export interface BookInfo {
  id: string
  path: string
  title: string
  pageCount: number
  sizes: { width: number; height: number }[]
  direction: Direction
  /** Set when the book was made from a web page. */
  web?: WebBookInfo
}

export interface WebBlock { id: string; tag: string; text: string }
export interface WebBookInfo {
  source: string
  blocks: WebBlock[]
  /** One mark per page. Pages with equal marks look the same. */
  marks: string[]
}

export interface PageItem {
  /** Objects that make up the item. A paragraph is made of many. */
  ids: string[]
  kind: ObjectKind
  /** First words of a text block. */
  text: string
  /** Block of the web page this belongs to, for books made from the web. */
  block?: string
  /** Which of the printed pages it is on. Enlarged text can fill more than one. */
  part: number
  removed: boolean
  /** In displayed page coordinates, with the origin at the bottom left. */
  rect: Rect
  /** True for a picture that covers the page, as in a scanned book. */
  wholePage: boolean
}

export interface PrinterInfo {
  name: string
  label: string
  isDefault: boolean
  /** True for the built-in "printer" that saves PDF files. */
  virtual: boolean
}

/** How one printer handles a flipped stack, learned from the test sheets. `core/printerTest.ts` turns the answers into these. */
export interface PrinterProfile {
  /** Backs must be turned upside down to line up with the fronts. */
  flipBacks: boolean
  /** Backs must be sent in the opposite order to the fronts. */
  reverseBacks: boolean
  /** Backs must be sent last sheet first, or the finished stack comes out in the wrong order to fold. */
  reverseStack: boolean
  /** The empty side must face you when the stack goes back in. Otherwise the printed side must. */
  turnOver: boolean
  /** The test sheets marked the edge that goes back in first. The first version of the test left that to the person. */
  edgeMarked: boolean
  tested: boolean
}

export const UNTESTED_PROFILE: PrinterProfile = { flipBacks: true, reverseBacks: false, reverseStack: false, turnOver: true, edgeMarked: true, tested: false }

export const DEFAULT_SETTINGS: BookSettings = {
  binding: 'booklet', direction: 'ltr', blanks: 'end', sheetsPerGroup: 'auto',
  margins: { outerMm: 8, spineMm: 12 }, trimMargins: true, pageNumbers: NO_PAGE_NUMBERS, blackAndWhite: true, inkSaver: true
}

export const noEdits = (pageCount: number): BookEdits => ({
  order: Array.from({ length: pageCount }, (_, i) => i),
  removed: {}, erased: {}, pictures: {}, pageInk: {}, crop: {}, removeAllPictures: false, formats: {}, closeGaps: true
})

export interface RawImage { width: number; height: number; /** RGBA */ data: Uint8Array }

/** How a page was cleaned: not at all, by recolouring its objects, or as one picture. */
export type Method = 'original' | 'objects' | 'picture'

/** One page of the finished book: a page of the file, or a later part of it when its text was enlarged. */
export interface BookPage { source: number; part: number }
