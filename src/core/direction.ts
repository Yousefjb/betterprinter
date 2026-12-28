import type { Direction } from './imposition'

const RTL_LETTERS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/gu
const LETTERS = /\p{L}/gu

/** A book is right-to-left when at least 40% of its letters are Arabic or Hebrew. Code samples lower the share. */
export function detectDirection(text: string): Direction {
  const all = text.match(LETTERS)?.length ?? 0
  const rtl = text.match(RTL_LETTERS)?.length ?? 0
  return all > 0 && rtl / all >= 0.4 ? 'rtl' : 'ltr'
}
