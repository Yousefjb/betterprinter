import type { BlankPlacement, Binding, Direction } from '../core/imposition'
import type { Margins } from '../core/layout'
import type { Rect } from '../engine/geometry'
import type { ObjectKind } from '../engine/pdfium'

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
}

export interface BookSettings {
  binding: Binding
  direction: Direction
  blanks: BlankPlacement
  sheetsPerGroup: number | 'auto'
  margins: Margins
  trimMargins: boolean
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
}

export interface PageItem {
  /** Objects that make up the item. A paragraph is made of many. */
  ids: string[]
  kind: ObjectKind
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

/** How one printer handles a flipped stack, learned from the test sheets. */
export interface PrinterProfile {
  /** Backs must be turned upside down to line up with the fronts. */
  flipBacks: boolean
  /** Backs must be sent in the opposite order. */
  reverseBacks: boolean
  /** The stack must be turned over before it goes back in. */
  turnOver: boolean
  tested: boolean
}

export const UNTESTED_PROFILE: PrinterProfile = { flipBacks: true, reverseBacks: false, turnOver: true, tested: false }

export const DEFAULT_SETTINGS: BookSettings = {
  binding: 'booklet', direction: 'ltr', blanks: 'end', sheetsPerGroup: 'auto',
  margins: { outerMm: 8, spineMm: 12 }, trimMargins: true, blackAndWhite: true, inkSaver: true
}

export const noEdits = (pageCount: number): BookEdits => ({
  order: Array.from({ length: pageCount }, (_, i) => i),
  removed: {}, erased: {}, pictures: {}, pageInk: {}, crop: {}, removeAllPictures: false
})

export interface RawImage { width: number; height: number; /** RGBA */ data: Uint8Array }

/** How a page was cleaned: not at all, by recolouring its objects, or as one picture. */
export type Method = 'original' | 'objects' | 'picture'
