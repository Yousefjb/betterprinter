/** Entry point of the PDF process. Answers requests from the main process one message at a time. */
import { BookEngine } from './book'

export type EngineMethod = 'open' | 'close' | 'page' | 'items' | 'pages' | 'side' | 'write' | 'writeTest'
export interface EngineRequest { call: number; method: EngineMethod; args: unknown[] }
export type EngineReply =
  | { call: number; value: unknown }
  | { call: number; error: { name: string; message: string } }
  | { call: number; progress: [number, number] }

const engine = BookEngine.start()

process.parentPort.on('message', async ({ data }: { data: EngineRequest }) => {
  const { call, method, args } = data
  const reply = (message: EngineReply): void => process.parentPort.postMessage(message)
  try {
    const target = await engine
    const progress = (done: number, total: number): void => reply({ call, progress: [done, total] })
    const all = method === 'side' ? [...args, progress] : args
    reply({ call, value: await (target[method] as (...a: unknown[]) => unknown).apply(target, all) })
  } catch (error) {
    const { name, message } = error instanceof Error ? error : { name: 'Error', message: String(error) }
    reply({ call, error: { name, message } })
  }
})
