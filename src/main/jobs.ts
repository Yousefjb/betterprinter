import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { batches, impose } from '../core/imposition'
import { pageLabel } from '../core/pageList'
import type { Face } from '../core/layout'
import { NEW_JOB, next, resume, sheetsToPrint, type JobEvent } from '../core/job'
import type { JobView, NewJob } from '../shared/api'
import { DEFAULT_SETTINGS, UNTESTED_PROFILE, noEdits, type BookEdits, type PrinterProfile, type RawImage } from '../shared/types'
import type { EngineClient } from './engineClient'
import type { Printers } from './printing/printers'
import { readJson, writeJson } from './store'

interface Job { view: JobView; edits: BookEdits }

/** Print jobs that survive closing the app. Each keeps its own copy of the book. */
export class Jobs {
  private readonly jobs = new Map<string, Job>()
  /** Open books by job. Promises, so two requests at once share one book. */
  private readonly books = new Map<string, Promise<string>>()
  /** Kept in memory only. A resumed job asks for the password again. */
  private readonly passwords = new Map<string, string>()
  private readonly running = new Map<string, AbortController>()
  private saving: Promise<void> = Promise.resolve()

  constructor(
    private readonly folder: string, private readonly engine: EngineClient, private readonly printers: Printers,
    private readonly notify: (job: JobView) => void
  ) {}

  async load(): Promise<void> {
    await mkdir(this.folder, { recursive: true })
    for (const id of await readdir(this.folder)) {
      const job = await readJson<Job>(join(this.folder, id, 'job.json'))
      if (!job) continue
      // Jobs saved by an older version lack newer settings.
      job.edits = { ...noEdits(0), ...job.edits }
      job.view = {
        ...job.view, settings: { ...DEFAULT_SETTINGS, ...job.view.settings }, profile: { ...UNTESTED_PROFILE, edgeMarked: false, ...(job.view.profile as Partial<PrinterProfile>) },
        pageNames: job.view.pageNames ?? job.edits.order.map((source) => pageLabel({ source, part: 0 })),
        state: resume(job.view.state), status: '', error: '', needsPassword: false
      }
      this.jobs.set(id, job)
    }
  }

  list(): JobView[] {
    return [...this.jobs.values()].map((j) => j.view).sort((a, b) => b.updated - a.updated)
  }

  async create({ bookId, edits, settings, printer, sheetsPerRound }: NewJob, title: string): Promise<JobView> {
    const info = (await this.printers.list()).find((p) => p.name === printer)
    if (!info) throw new Error('This printer is no longer available. Check that it is on and connected.')
    const pages = await this.engine.on('pages', bookId, edits, settings)
    const sheets = impose(pages.length, settings)
    if (!sheets.length) throw new Error('There are no pages to print.')
    const id = randomUUID()
    await mkdir(join(this.folder, id), { recursive: true })
    // On most Macs this copy takes no extra space.
    await copyFile(this.engine.pathOf(bookId), this.bookFile(id), constants.COPYFILE_FICLONE)
    const view: JobView = {
      id, title, printer, printerLabel: info.label, updated: Date.now(), settings, sheetCount: sheets.length, pageNames: pages.map(pageLabel),
      rounds: batches(sheets, settings.binding, sheetsPerRound).map((b) => b.map((s) => s.index)),
      state: NEW_JOB, status: '', error: '', needsPassword: false, profile: info.profile
    }
    this.jobs.set(id, { view, edits })
    const password = this.engine.passwordOf(bookId)
    if (password) this.passwords.set(id, password)
    await this.save(id)
    return view
  }

  async send(id: string, event: JobEvent): Promise<void> {
    const job = this.jobs.get(id)
    if (!job) throw new Error('This print job no longer exists.')
    // Results come from the printer, never from a button.
    if (event.type === 'printed' || event.type === 'failed') return
    // Fronts and backs must be sent for the same paper handling, so a new test only counts from the next fronts.
    if (event.type === 'start') job.view = { ...job.view, profile: await this.printers.profile(job.view.printer) }
    await this.apply(job, event)
  }

  private async apply(job: Job, event: JobEvent, error = ''): Promise<void> {
    const before = job.view.state
    const state = next(before, event, job.view.rounds.length)
    if (state === before) return
    job.view = { ...job.view, state, status: '', error, updated: Date.now() }
    this.notify(job.view)
    await this.save(job.view.id)
    if (state.phase === 'printing-fronts' || state.phase === 'printing-backs') void this.print(job)
  }

  private async print(job: Job): Promise<void> {
    const { id, state, rounds, settings, printer, title, profile } = job.view
    const face = state.phase === 'printing-fronts' ? 'front' : 'back'
    const sheets = sheetsToPrint(state, rounds[state.round])
    const abort = new AbortController()
    this.running.set(id, abort)
    const status = (message: string): void => {
      if (job.view.status === message) return
      job.view = { ...job.view, status: message }
      this.notify(job.view)
    }
    let folder = ''
    try {
      status('Preparing the pages…')
      folder = await mkdtemp(join(tmpdir(), 'betterprinter-'))
      const file = join(folder, 'sheets.pdf')
      await this.engine.on('write', await this.book(id), job.edits, settings, sheets, face, profile, file)
      if (abort.signal.aborted) throw new Error('Printing was cancelled.')
      await this.printers.print(
        { file, printer, title: `${title} - round ${state.round + 1} ${face}s`, blackAndWhite: settings.blackAndWhite }, status, abort.signal)
      await this.apply(job, { type: 'printed' })
    } catch (error) {
      job.view = { ...job.view, needsPassword: error instanceof Error && error.name === 'PasswordRequiredError' }
      await this.apply(job, { type: 'failed' }, error instanceof Error ? error.message : String(error))
    } finally {
      this.running.delete(id)
      if (folder) await rm(folder, { recursive: true, force: true })
    }
  }

  /** Checks and remembers the password of a resumed job's book. */
  async unlock(id: string, password: string): Promise<void> {
    const job = this.jobs.get(id)
    if (!job) throw new Error('This print job no longer exists.')
    const { id: book } = await this.engine.open(this.bookFile(id), password)
    this.books.set(id, Promise.resolve(book))
    this.passwords.set(id, password)
    job.view = { ...job.view, needsPassword: false, error: '' }
    this.notify(job.view)
  }

  cancel(id: string): void {
    this.running.get(id)?.abort()
  }

  async remove(id: string): Promise<void> {
    if (!this.jobs.has(id)) return
    this.cancel(id)
    this.jobs.delete(id)
    this.passwords.delete(id)
    const book = this.books.get(id)
    this.books.delete(id)
    if (book) await book.then((opened) => this.engine.close(opened), () => undefined)
    await this.saving
    await rm(join(this.folder, id), { recursive: true, force: true })
  }

  private bookFile(id: string): string {
    return join(this.folder, id, 'book.pdf')
  }

  private book(id: string): Promise<string> {
    let book = this.books.get(id)
    if (!book) {
      book = this.engine.open(this.bookFile(id), this.passwords.get(id)).then((info) => info.id)
      this.books.set(id, book)
      book.catch(() => this.books.delete(id))
    }
    return book
  }

  async side(id: string, sheet: number, face: Face, width: number): Promise<RawImage> {
    const job = this.jobs.get(id)
    if (!job) throw new Error('This print job no longer exists.')
    return this.engine.on('side', await this.book(id), job.edits, job.view.settings, sheet, face, width)
  }

  private save(id: string): Promise<void> {
    this.saving = this.saving.then(async () => {
      const job = this.jobs.get(id)
      if (job) await writeJson(join(this.folder, id, 'job.json'), job)
    })
    return this.saving
  }
}
