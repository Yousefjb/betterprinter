import { app } from 'electron'
import { join } from 'node:path'
import type { PrinterInfo } from '../../shared/types'
import { PrintError, type PrinterDriver, type PrintRequest } from './driver'

/** Loaded on first use, because the package only works on Windows and is written in the older CommonJS format. */
const library = async (): Promise<typeof import('pdf-to-printer')> => (await import('pdf-to-printer')).default

/** Prints through SumatraPDF, which comes with `pdf-to-printer`. */
export class WindowsDriver implements PrinterDriver {
  async list(): Promise<PrinterInfo[]> {
    const { getDefaultPrinter, getPrinters } = await library()
    const [printers, preferred] = await Promise.all([getPrinters(), getDefaultPrinter().catch(() => null)])
    return printers.map((p) => ({ name: p.name, label: p.name, isDefault: p.name === preferred?.name, virtual: false }))
  }

  async print(request: PrintRequest, onStatus: (message: string) => void, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new PrintError('Printing was cancelled.')
    onStatus('Sending to the printer…')
    const { print } = await library()
    try {
      await print(request.file, {
        printer: request.printer, side: 'simplex', scale: 'noscale', paperSize: 'A4', orientation: 'portrait',
        monochrome: request.blackAndWhite, silent: true,
        // Programs cannot run from inside the packaged archive, so the installer unpacks this one.
        ...(app.isPackaged && {
          sumatraPdfPath: join(process.resourcesPath, 'app.asar.unpacked/node_modules/pdf-to-printer/dist/SumatraPDF-3.4.6-32.exe')
        })
      })
    } catch (error) {
      throw new PrintError(`The printer did not accept the job. ${error instanceof Error ? error.message : ''}`.trim())
    }
  }
}
