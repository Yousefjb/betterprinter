import type { Direction } from './imposition'

export interface PageNumbers {
  position: 'none' | 'center' | 'outside'
  /** Number printed on the first page. */
  first: number
  /** Leaves the first page, often a cover or title, without a number. The next page still counts on from it. */
  skipFirst: boolean
  /** Writes ١٢٣ in right-to-left books. Other books always use 123. */
  arabicDigits: boolean
}

export const NO_PAGE_NUMBERS: PageNumbers = { position: 'none', first: 1, skipFirst: false, arabicDigits: true }

/** Text for book page `index`, counted from 0 without blanks, or null when it gets no number. */
export function pageNumber(index: number, { position, first, skipFirst, arabicDigits }: PageNumbers, direction: Direction): string | null {
  if (position === 'none' || (skipFirst && index === 0)) return null
  const text = String(first + index)
  return arabicDigits && direction === 'rtl' ? text.replace(/\d/g, (d) => String.fromCharCode(0x660 + Number(d))) : text
}
