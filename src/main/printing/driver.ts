import type { PrinterInfo } from '../../shared/types'

export interface PrintRequest {
  /** PDF with one portrait A4 page per side, already turned the right way. */
  file: string
  printer: string
  title: string
  blackAndWhite: boolean
}

export interface PrinterDriver {
  list(): Promise<PrinterInfo[]>
  /** Sends the file and resolves when the print queue is finished with it. */
  print(request: PrintRequest, onStatus: (message: string) => void, signal: AbortSignal): Promise<void>
}

export class PrintError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PrintError'
  }
}
