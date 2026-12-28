import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const sample = (name: string): string => join(import.meta.dirname, '..', 'tests', 'samples', `${name}.pdf`)

const START = process.env.CI ? 60_000 : 8_000

export class Harness {
  app!: ElectronApplication
  page!: Page
  constructor(readonly folder: string) {}

  async start(): Promise<void> {
    this.app = await _electron.launch({
      // BP_APP tests an installed copy instead of the source folder.
      ...(process.env.BP_APP ? { executablePath: process.env.BP_APP, args: [] } : { args: [join(import.meta.dirname, '..')] }), env: { ...(process.env as Record<string, string>), BETTERPRINTER_TEST_FOLDER: this.folder }, timeout: START
    })
    this.page = await this.app.firstWindow({ timeout: START })
    await this.page.waitForSelector('.home')
  }

  async open(name: string): Promise<void> {
    await this.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, sample(name))
    await this.page.getByRole('button', { name: 'Choose a PDF' }).click()
    await this.page.waitForSelector('.stage canvas[data-ready]')
  }

  /** Opens the print page with the given printer. */
  async print(printer = 'Save as PDF files (no paper)'): Promise<void> {
    await this.page.getByRole('button', { name: 'Print', exact: true }).click()
    await this.page.getByRole('button', { name: 'Change' }).click()
    await this.page.getByLabel('Printer').selectOption({ label: printer })
    await this.page.getByRole('button', { name: 'Done' }).click()
  }

  async printed(): Promise<string[]> {
    return (await readdir(join(this.folder, 'printed')).catch(() => [])).sort()
  }

  shot(name: string): Promise<Buffer> {
    return this.page.screenshot({ path: join(import.meta.dirname, '..', 'tests', 'output', `app-${name}.png`) })
  }
}

export const test = base.extend<{ bp: Harness }>({
  bp: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'bp-e2e-'))
    const harness = new Harness(folder)
    await harness.start()
    await use(harness)
    await harness.app.close()
    await rm(folder, { recursive: true, force: true })
  }
})
export { expect }
