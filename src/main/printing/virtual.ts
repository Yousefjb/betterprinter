import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { PrinterInfo } from '../../shared/types'
import type { PrinterDriver, PrintRequest } from './driver'

export const VIRTUAL_PRINTER = 'betterprinter-files'

/** "Prints" by saving numbered PDF files. Useful for trying a job without paper, and for the tests. */
export class VirtualDriver implements PrinterDriver {
  constructor(
    private readonly folder: string,
    private readonly info: PrinterInfo = { name: VIRTUAL_PRINTER, label: 'Save as PDF files (no paper)', isDefault: false, virtual: true }
  ) {}

  async list(): Promise<PrinterInfo[]> {
    return [this.info]
  }

  async print(request: PrintRequest, onStatus: (message: string) => void): Promise<void> {
    onStatus('Saving…')
    await mkdir(this.folder, { recursive: true })
    const number = (await readdir(this.folder)).filter((f) => f.endsWith('.pdf')).length + 1
    const name = request.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 100)
    await copyFile(request.file, join(this.folder, `${String(number).padStart(3, '0')} ${name}.pdf`))
  }
}
