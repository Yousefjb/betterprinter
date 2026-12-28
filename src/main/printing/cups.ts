import { execFile } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { PrinterInfo } from '../../shared/types'
import { PrintError, type PrinterDriver, type PrintRequest } from './driver'

const exec = promisify(execFile)
/** Plain English output, so the text can be parsed whatever language the computer uses. */
const env = { ...process.env, LC_ALL: 'C', LANG: 'C' }
const run = async (command: string, args: string[]): Promise<string> =>
  (await exec(command, args, { env, timeout: 30_000 })).stdout

export interface DriverOption { key: string; label: string; choices: string[] }

/** Reads `lpoptions -l`, whose lines look like "ColorModel/Color Mode: *RGB Gray". */
export function parseOptions(text: string): DriverOption[] {
  return text.split('\n').flatMap((line) => {
    const match = /^([^/:\s]+)(?:\/([^:]*))?:\s*(.*)$/.exec(line)
    if (!match) return []
    return [{ key: match[1], label: match[2] ?? match[1], choices: match[3].split(/\s+/).filter(Boolean).map((c) => c.replace(/^\*/, '')) }]
  })
}

/** Print settings this printer understands. Unknown ones are left out because some drivers reject them. */
export function jobOptions(options: DriverOption[], blackAndWhite: boolean): string[] {
  // Some drivers, such as Epson's, print the last page first by themselves. Only `printOrder` may decide the order.
  const result = ['media=A4', 'sides=one-sided', 'print-scaling=none', 'number-up=1', 'outputorder=normal',
    `print-color-mode=${blackAndWhite ? 'monochrome' : 'color'}`]
  const find = (key: string): DriverOption | undefined => options.find((o) => o.key === key)
  const pick = (key: string, wanted: string[]): void => {
    const choice = wanted.find((w) => find(key)?.choices.includes(w))
    if (choice) result.push(`${key}=${choice}`)
  }
  if (blackAndWhite) {
    pick('ColorModel', ['Mono', 'Gray', 'KGray', 'Grayscale', 'Black'])
    // Epson: 1 is colour, 0 is black ink only.
    pick('EPIJ_Ink_', ['0'])
  }
  // Blank sides must still go through the printer, or every later sheet would be out of step.
  for (const option of options) {
    if (/skip blank/i.test(option.label) && option.choices.includes('0')) result.push(`${option.key}=0`)
  }
  return result
}

export class CupsDriver implements PrinterDriver {
  async list(): Promise<PrinterInfo[]> {
    let names: string[]
    try {
      names = (await run('lpstat', ['-e'])).split('\n').map((l) => l.trim()).filter(Boolean)
    } catch {
      return [] // lpstat fails when no printer has been added yet.
    }
    const fallback = await run('lpstat', ['-d']).catch(() => '')
    const preferred = /destination:\s*(\S+)/.exec(fallback)?.[1]
    return names.map((name) => ({ name, label: name.replace(/_/g, ' '), isDefault: name === preferred, virtual: false }))
  }

  async print(request: PrintRequest, onStatus: (message: string) => void, signal: AbortSignal): Promise<void> {
    const options = parseOptions(await run('lpoptions', ['-p', request.printer, '-l']).catch(() => ''))
    const args = ['-d', request.printer, '-t', request.title,
      ...jobOptions(options, request.blackAndWhite).flatMap((o) => ['-o', o]), '--', request.file]
    let reply: string
    try {
      reply = await run('lp', args)
    } catch (error) {
      throw new PrintError(`The printer did not accept the job. ${(error as { stderr?: string }).stderr?.trim() ?? ''}`.trim())
    }
    const job = /request id is (\S+)/.exec(reply)?.[1]
    if (!job) throw new PrintError('The printer did not confirm the job.')

    while ((await run('lpstat', ['-W', 'not-completed', '-o', request.printer])).split('\n').some((l) => l.split(/\s+/)[0] === job)) {
      if (signal.aborted) {
        await run('cancel', [job]).catch(() => undefined)
        throw new PrintError('Printing was cancelled.')
      }
      onStatus(statusMessage(await run('lpstat', ['-l', '-p', request.printer]).catch(() => '')))
      await sleep(1000)
    }
  }
}

export function statusMessage(text: string): string {
  const alerts = /Alerts:\s*(.*)/.exec(text)?.[1] ?? ''
  if (/media-(empty|needed)/.test(alerts)) return 'The printer is out of paper. Add paper to continue.'
  if (/media-jam/.test(alerts)) return 'Paper is jammed. Clear it to continue.'
  if (/offline|connecting-to-device/.test(alerts)) return 'Waiting for the printer. Check that it is on and connected.'
  if (/(marker-supply|ink).*empty/.test(alerts)) return 'The printer is out of ink.'
  if (/door-open|cover-open/.test(alerts)) return 'The printer cover is open.'
  if (/disabled/.test(text)) return 'The printer is paused. Resume it in your computer’s printer settings.'
  return 'Printing…'
}
