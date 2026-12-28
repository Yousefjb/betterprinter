import { create } from 'zustand'
import type { JobView, WebState } from '../shared/api'
import { DEFAULT_SETTINGS, noEdits, type BookEdits, type BookInfo, type BookSettings } from '../shared/types'

export type Screen = 'home' | 'web' | 'edit' | 'layout' | 'print'

interface State {
  screen: Screen
  book: BookInfo | null
  edits: BookEdits
  past: BookEdits[]
  future: BookEdits[]
  settings: BookSettings
  page: number
  jobs: JobView[]
  job: string | null
  web: WebState
  error: string
  progress: [number, number] | null

  go(screen: Screen): void
  use(book: BookInfo): void
  edit(change: (edits: BookEdits) => Partial<BookEdits>): void
  undo(): void
  redo(): void
  set(change: Partial<BookSettings>): void
  show(page: number): void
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

export const useApp = create<State>((set, get) => ({
  screen: 'home', book: null, edits: noEdits(0), past: [], future: [], settings: savedSettings(), page: 0,
  jobs: [], job: null, error: '', progress: null,
  web: { url: '', title: '', loading: false, error: '', picking: false, hidden: 0 },

  go: (screen) => set({ screen, error: '' }),
  use: (book) => {
    const old = get().book
    if (old) void window.api.closeBook(old.id)
    set({
      book, edits: noEdits(book.pageCount), past: [], future: [], page: 0, screen: 'edit', job: null, error: '',
      settings: { ...get().settings, direction: book.direction }
    })
  },
  edit: (change) => set((s) => ({ edits: { ...s.edits, ...change(s.edits) }, past: [...s.past.slice(-199), s.edits], future: [] })),
  undo: () => set((s) => {
    const last = s.past.at(-1)
    return last ? { edits: last, past: s.past.slice(0, -1), future: [s.edits, ...s.future] } : s
  }),
  redo: () => set((s) => (s.future.length ? { edits: s.future[0], past: [...s.past, s.edits], future: s.future.slice(1) } : s)),
  set: (change) => {
    const settings = { ...get().settings, ...change }
    localStorage.setItem(SAVED, JSON.stringify(settings))
    set({ settings })
  },
  show: (page) => set({ page }),
  fail: (error) => set({ error: error instanceof Error ? error.message : String(error) })
}))

/** Runs something that can fail and shows the reason if it does. */
export function attempt(action: () => Promise<unknown>): void {
  useApp.setState({ error: '' })
  action().catch(useApp.getState().fail)
}
