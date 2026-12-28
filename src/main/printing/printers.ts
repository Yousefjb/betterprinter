import type { Printer } from '../../shared/api'
import { UNTESTED_PROFILE, type PrinterProfile } from '../../shared/types'
import { readJson, writeJson } from '../store'
import { PrintError, type PrinterDriver, type PrintRequest } from './driver'

/** All printers, with what we learned about how each one handles paper. */
export class Printers {
  constructor(private readonly drivers: PrinterDriver[], private readonly file: string) {}

  private async profiles(): Promise<Record<string, PrinterProfile>> {
    const saved = (await readJson<Record<string, Partial<PrinterProfile>>>(this.file)) ?? {}
    // Printers tested with an older version lack newer answers.
    return Object.fromEntries(Object.entries(saved).map(([name, profile]) => [name, { ...UNTESTED_PROFILE, ...profile }]))
  }

  async list(): Promise<Printer[]> {
    const [profiles, ...lists] = await Promise.all([this.profiles(), ...this.drivers.map((d) => d.list())])
    // Saved files are read on screen, so there is no paper handling to test.
    return lists.flat().map((p) => ({ ...p, profile: profiles[p.name] ?? { ...UNTESTED_PROFILE, tested: p.virtual } }))
  }

  async profile(name: string): Promise<PrinterProfile> {
    return (await this.profiles())[name] ?? UNTESTED_PROFILE
  }

  async save(name: string, profile: PrinterProfile): Promise<void> {
    await writeJson(this.file, { ...(await this.profiles()), [name]: profile })
  }

  async print(request: PrintRequest, onStatus: (message: string) => void, signal: AbortSignal): Promise<void> {
    for (const driver of this.drivers) {
      if ((await driver.list()).some((p) => p.name === request.printer)) return driver.print(request, onStatus, signal)
    }
    throw new PrintError('This printer is no longer available. Check that it is on and connected.')
  }
}
