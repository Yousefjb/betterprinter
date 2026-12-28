import { create } from 'zustand'
import { NO_WEB_EDITS, type WebEdits } from '../core/format'
import { transferEdits } from '../core/transfer'
import type { JobView, WebState } from '../shared/api'
import { DEFAULT_SETTINGS, noEdits, type BookEdits, type BookInfo, type BookSettings } from '../shared/types'

export type Screen = 'home' | 'web' | 'edit' | 'layout' | 'print'

/** One step to go back to. A web book has a new PDF after every edit, so the book belongs to the step. */
interface Step { edits: BookEdits; book: BookInfo }

interface State {
  screen: Screen
  book: BookInfo | null
  edits: BookEdits
  past: Step[]
  future: Step[]
  /** Edits of the web page that are still being laid out. */
  pending: WebEdits | null
  notice: string
  settings: BookSettings
  page: number
  /** Later part of a page whose text was enlarged. */
  part: number
  jobs: JobView[]
  job: string | null
  web: WebState
  error: string
  progress: [number, number] | null

  go(screen: Screen): void
  use(book: BookInfo): void
  edit(change: (edits: BookEdits) => Partial<BookEdits>): void
  editWeb(change: (edits: WebEdits) => Partial<WebEdits>): void
  undo(): void
  redo(): void
  set(change: Partial<BookSettings>): void
  show(page: number, part?: number): void
  fail(error: unknown): void
}

const SAVED = 'settings'
function savedSettings(): BookSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Partial<BookSettings>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
let round = 0

export const useApp = create<State>((set, get) => ({
  screen: 'home', book: null, edits: noEdits(0), past: [], future: [], pending: null, notice: '', settings: savedSettings(), page: 0, part: 0,
  jobs: [], job: null, error: '', progress: null,
  web: { url: '', title: '', loading: false, error: '', picking: false, hidden: 0 },

  go: (screen) => set({ screen, error: '' }),
  use: (book) => {
    const { book: old, past, future } = get()
    const ids = new Set([...past, ...future].map((s) => s.book.id).concat(old ? [old.id] : []))
    for (const id of ids) void window.api.closeBook(id)
    if (old?.web && old.web.source !== book.web?.source) void window.api.webClose(old.web.source)
    clearTimeout(timer)
    round++
    set({
      book, edits: noEdits(book.pageCount), past: [], future: [], pending: null, notice: '', page: 0, part: 0, screen: 'edit', job: null, error: '',
      settings: { ...get().settings, direction: book.direction }
    })
  },
  edit: (change) => set((s) => (s.book
    ? { edits: { ...s.edits, ...change(s.edits) }, past: [...s.past.slice(-199), { edits: s.edits, book: s.book }], future: [], notice: '' } : s)),
  editWeb: (change) => {
    const { book, edits, pending } = get()
    const source = book?.web?.source
    if (!source) return
    const current = pending ?? edits.web ?? NO_WEB_EDITS
    const web = { ...current, ...change(current) }
    set({ pending: web, error: '' })
    // Dragging a slider sends many changes. Only the last one is laid out.
    clearTimeout(timer)
    const mine = ++round
    timer = setTimeout(() => {
      window.api.webRender(source, web).then((fresh) => {
        const now = get()
        if (mine !== round || !now.book) { void window.api.closeBook(fresh.id); return }
        const { edits: moved, lost } = transferEdits(now.edits, now.book, fresh)
        set({
          book: fresh, edits: { ...moved, web }, pending: null, future: [], past: [...now.past.slice(-199), { edits: now.edits, book: now.book }],
          page: Math.min(now.page, fresh.pageCount - 1), part: 0,
          notice: lost ? 'Some erased, cropped or deleted pages changed, so those page edits were cleared. Undo brings them back.' : ''
        })
      }, (error: unknown) => { if (mine === round) { set({ pending: null }); get().fail(error) } })
    }, 120)
  },
  undo: () => set((s) => {
    const last = s.past.at(-1)
    if (!last || !s.book) return s
    return { ...last, page: Math.min(s.page, last.book.pageCount - 1), part: 0, notice: '', past: s.past.slice(0, -1), future: [{ edits: s.edits, book: s.book }, ...s.future] }
  }),
  redo: () => set((s) => {
    const next = s.future[0]
    if (!next || !s.book) return s
    return { ...next, page: Math.min(s.page, next.book.pageCount - 1), part: 0, notice: '', past: [...s.past, { edits: s.edits, book: s.book }], future: s.future.slice(1) }
  }),
  set: (change) => {
    const settings = { ...get().settings, ...change }
    localStorage.setItem(SAVED, JSON.stringify(settings))
    set({ settings })
  },
  show: (page, part = 0) => set({ page, part }),
  fail: (error) => set({ error: error instanceof Error ? error.message : String(error) })
}))

/** Runs something that can fail and shows the reason if it does. */
export function attempt(action: () => Promise<unknown>): void {
  useApp.setState({ error: '' })
  action().catch(useApp.getState().fail)
}
