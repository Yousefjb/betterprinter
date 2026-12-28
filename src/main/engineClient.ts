import { utilityProcess, type UtilityProcess } from 'electron'
import { join } from 'node:path'
import type { BookEngine } from '../engine/book'
import type { EngineMethod, EngineReply } from '../engine/host'
import type { BookInfo } from '../shared/types'

const OPEN_LIMIT = 8

interface Waiting { resolve: (value: unknown) => void; reject: (error: Error) => void }

/** Talks to the PDF process and starts a new one if it stops. */
export class EngineClient {
  private child: UtilityProcess | null = null
  private calls = 0
  private readonly waiting = new Map<number, Waiting>()
  /** Books to open again after a restart, with the numbers the new process gave them. */
  private readonly opened = new Map<string, { path: string; password?: string; outlines?: string; current: string }>()

  constructor(private readonly onProgress: (done: number, total: number) => void) {}

  private process(): UtilityProcess {
    if (this.child) return this.child
    const child = utilityProcess.fork(join(import.meta.dirname, 'engine.js'), [], { serviceName: 'BetterPrinter PDF' })
    child.on('message', (reply: EngineReply) => {
      if ('progress' in reply) return this.onProgress(...reply.progress)
      const call = this.waiting.get(reply.call)
      this.waiting.delete(reply.call)
      if ('error' in reply) call?.reject(Object.assign(new Error(reply.error.message), { name: reply.error.name }))
      else call?.resolve(reply.value)
    })
    child.on('exit', () => {
      this.child = null
      for (const book of this.opened.values()) book.current = ''
      for (const { reject } of this.waiting.values()) reject(new Error('This PDF could not be processed. Try again, or remove the page that causes it.'))
      this.waiting.clear()
    })
    this.child = child
    return child
  }

  private call<T>(method: EngineMethod, ...args: unknown[]): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const call = ++this.calls
      this.waiting.set(call, { resolve: resolve as (value: unknown) => void, reject })
      this.process().postMessage({ call, method, args })
    })
  }

  async open(path: string, password?: string, outlines?: string): Promise<BookInfo> {
    const info = await this.call<BookInfo>('open', path, password, outlines)
    this.opened.set(info.id, { path, password, outlines, current: info.id })
    this.rest(info.id)
    return info
  }

  /** Every edit of a web book makes a new PDF. Only the latest few stay in memory; undo opens older ones again. */
  private rest(latest: string): void {
    const live = [...this.opened].filter(([id, book]) => book.current && id !== latest)
    for (const [, book] of live.slice(0, Math.max(0, live.length - OPEN_LIMIT + 1))) {
      void this.call('close', book.current).catch(() => undefined)
      book.current = ''
    }
  }

  async close(id: string): Promise<void> {
    const book = this.opened.get(id)
    this.opened.delete(id)
    if (book?.current) await this.call('close', book.current)
  }

  pathOf(id: string): string {
    const book = this.opened.get(id)
    if (!book) throw new Error('This book is no longer open.')
    return book.path
  }

  passwordOf(id: string): string | undefined {
    return this.opened.get(id)?.password
  }

  /** Runs a method on an open book, opening it again first if the PDF process was restarted. */
  async on<M extends 'page' | 'items' | 'pages' | 'side' | 'write'>(
    method: M, id: string, ...args: unknown[]
  ): Promise<Awaited<ReturnType<BookEngine[M]>>> {
    const book = this.opened.get(id)
    if (!book) throw new Error('This book is no longer open.')
    if (!book.current) {
      book.current = (await this.call<BookInfo>('open', book.path, book.password, book.outlines)).id
      this.opened.delete(id)
      this.opened.set(id, book)
      this.rest(id)
    }
    return this.call<Awaited<ReturnType<BookEngine[M]>>>(method, book.current, ...args)
  }

  writeTest(face: 'front' | 'back', file: string): Promise<void> {
    return this.call('writeTest', face, file)
  }

  stop(): void {
    this.child?.kill()
  }
}
