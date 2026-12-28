/** What people call a page of the finished book. Enlarged text can turn one page into several parts. */
export const pageLabel = ({ source, part }: { source: number; part: number }): string => (part ? `${source + 1} (${part + 1})` : String(source + 1))

/** Reads page lists such as "1-20, 35". Returns page indexes from 0, or null when the text is not valid. */
export function parsePages(text: string, pageCount: number): number[] | null {
  // Arabic and Persian keyboards type their own digits.
  const plain = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
  const parts = plain.split(/[,،;\s]+(?![-–])/).filter(Boolean)
  const pages: number[] = []
  for (const part of parts) {
    const match = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part)
    if (!match) return null
    const from = Number(match[1])
    const to = Number(match[2] ?? match[1])
    if (from < 1 || to < from || to > pageCount) return null
    for (let n = from; n <= to; n++) pages.push(n - 1)
  }
  return pages.length ? [...new Set(pages)] : null
}

export function formatPages(order: number[]): string {
  const parts: string[] = []
  for (let i = 0; i < order.length;) {
    let j = i
    while (j + 1 < order.length && order[j + 1] === order[j] + 1) j++
    parts.push(j > i ? `${order[i] + 1}-${order[j] + 1}` : String(order[i] + 1))
    i = j + 1
  }
  return parts.join(', ')
}
