import type { BookEdits, BookSettings } from '../shared/types'

/** The parts of the edits and settings that affect one page. Equal keys mean an equal result. */
export function pageKey(index: number, edits: BookEdits, settings: Pick<BookSettings, 'blackAndWhite' | 'inkSaver'>): string {
  const ink = settings.blackAndWhite && settings.inkSaver
  return JSON.stringify([index, edits.removed[index], edits.erased[index], edits.pictures[index], edits.crop[index],
    edits.removeAllPictures, edits.formats[index], edits.closeGaps, settings.blackAndWhite, ink ? edits.pageInk[index] ?? 'auto' : 'off'])
}
