import type { JobEvent, JobState } from '../core/job'
import type { Face } from '../core/layout'
import type { WebEdits } from '../core/format'
import type { BookEdits, BookInfo, BookPage, BookSettings, Method, PageItem, PrinterInfo, PrinterProfile, RawImage } from './types'

export type Printer = PrinterInfo & { profile: PrinterProfile }

export interface JobView {
  id: string
  title: string
  printer: string
  printerLabel: string
  updated: number
  settings: BookSettings
  sheetCount: number
  /** What each page of the finished book is called, without the blanks. */
  pageNames: string[]
  /** Sheet numbers, from 0, printed in each round. */
  rounds: number[][]
  state: JobState
  /** What the printer is doing right now. */
  status: string
  error: string
  /** The book has a password that must be typed again after a restart. */
  needsPassword: boolean
  profile: PrinterProfile
}

export interface NewJob { bookId: string; edits: BookEdits; settings: BookSettings; printer: string; sheetsPerRound: number }

export interface WebState { url: string; title: string; loading: boolean; error: string; picking: boolean; hidden: number }
export interface Area { x: number; y: number; width: number; height: number }

/** Everything the screens can ask the rest of the app to do. */
export interface Api {
  openDialog(): Promise<BookInfo | null>
  openPath(path: string, password?: string): Promise<BookInfo>
  pathOf(file: File): string
  closeBook(id: string): Promise<void>
  page(id: string, index: number, width: number, edits: BookEdits | null, settings: BookSettings, part?: number): Promise<{ image: RawImage; method: Method }>
  items(id: string, index: number, edits: BookEdits, settings: BookSettings): Promise<PageItem[]>
  pages(id: string, edits: BookEdits, settings: BookSettings): Promise<BookPage[]>
  side(id: string, edits: BookEdits, settings: BookSettings, sheet: number, face: Face, width: number): Promise<RawImage>

  printers(): Promise<Printer[]>
  saveProfile(printer: string, profile: PrinterProfile): Promise<void>
  printTest(printer: string, face: Face): Promise<void>

  jobs(): Promise<JobView[]>
  createJob(job: NewJob): Promise<JobView>
  sendJob(id: string, event: JobEvent): Promise<void>
  cancelPrint(id: string): Promise<void>
  removeJob(id: string): Promise<void>
  /** Draws one side of a sheet of a print job. */
  jobSide(id: string, sheet: number, face: Face, width: number): Promise<RawImage>
  unlockJob(id: string, password: string): Promise<void>
  showFiles(): Promise<void>

  webShow(area: Area): Promise<void>
  webHide(): Promise<void>
  webGo(url: string): Promise<void>
  webBack(): Promise<void>
  webPick(on: boolean): Promise<void>
  webRestore(): Promise<void>
  webCapture(mode: 'article' | 'page'): Promise<BookInfo>
  /** Lays a web book out again with new edits. */
  webRender(source: string, edits: WebEdits): Promise<BookInfo>
  webClose(source: string): Promise<void>

  onJob(listener: (job: JobView) => void): () => void
  onProgress(listener: (done: number, total: number) => void): () => void
  onWeb(listener: (state: WebState) => void): () => void
  onWebBook(listener: (book: BookInfo) => void): () => void
}

export type Channel = Exclude<keyof Api, 'pathOf' | `on${string}`>
export type Envelope = { value: unknown } | { error: { name: string; message: string } }
