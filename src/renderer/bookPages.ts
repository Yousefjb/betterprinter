import { useEffect, useMemo, useState } from 'react'
import type { BookEdits, BookInfo, BookPage, BookSettings } from '../shared/types'

/** The pages of the finished book. Enlarged text can turn one page of a PDF into several. */
export function useBookPages(book: BookInfo | null, edits: BookEdits, settings: BookSettings): BookPage[] {
  const plain = useMemo(() => edits.order.map((source) => ({ source, part: 0 })), [edits.order])
  const formatted = Object.values(edits.formats).some((f) => Object.keys(f).length)
  const [counted, setCounted] = useState<{ edits: BookEdits; pages: BookPage[] } | null>(null)
  const id = book?.id
  useEffect(() => {
    if (!formatted || !id) return
    let stale = false
    window.api.pages(id, edits, settings).then((pages) => { if (!stale) setCounted({ edits, pages }) }, () => undefined)
    return () => { stale = true }
  }, [id, edits, settings, formatted])
  // While counting, the last known pages are closer to the truth than none.
  if (!formatted) return plain
  return counted && (counted.edits === edits || counted.edits.order === edits.order) ? counted.pages : plain
}

export const pageLabel = ({ source, part }: BookPage): string => (part ? `${source + 1} (${part + 1})` : String(source + 1))
