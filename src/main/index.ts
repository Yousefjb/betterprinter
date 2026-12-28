import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import type { JobEvent } from '../core/job'
import { NO_WEB_EDITS, type WebEdits } from '../core/format'
import type { Face } from '../core/layout'
import type { Area, Channel, Envelope, NewJob } from '../shared/api'
import type { BookEdits, BookInfo, BookSettings, PrinterProfile } from '../shared/types'
import { EngineClient } from './engineClient'
import { Jobs } from './jobs'
import { CupsDriver } from './printing/cups'
import { Printers } from './printing/printers'
import { VirtualDriver } from './printing/virtual'
import { WindowsDriver } from './printing/windows'
import { WebBooks } from './webBook'
import { PARTITION, WebCapture } from './webCapture'

// Tests point these somewhere temporary, so they never touch real jobs or real printers.
const testFolder = process.env.BETTERPRINTER_TEST_FOLDER
if (testFolder) app.setPath('userData', join(testFolder, 'data'))
const savedFiles = (): string => (testFolder ? join(testFolder, 'printed') : join(app.getPath('documents'), 'BetterPrinter'))

if (!testFolder && !app.requestSingleInstanceLock()) app.quit()

// Before it is packaged, the app would show Electron's icon. A packaged app gets its icon from the installer.
const devIcon = app.isPackaged ? undefined : join(app.getAppPath(), 'build', process.platform === 'darwin' ? 'icon-dock.png' : 'icon.png')

let window: BrowserWindow | null = null
const send = (channel: string, ...args: unknown[]): void => {
  if (window && !window.isDestroyed()) window.webContents.send(channel, ...args)
}

/** Registers a request the screens can make, and passes failures back as readable messages. */
function handle(channel: Channel, action: (...args: never[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args): Promise<Envelope> => {
    if (event.sender !== window?.webContents) return { error: { name: 'Error', message: 'Not allowed.' } }
    try {
      return { value: await action(...(args as never[])) }
    } catch (error) {
      const { name, message } = error instanceof Error ? error : { name: 'Error', message: String(error) }
      return { error: { name, message } }
    }
  })
}

async function start(): Promise<void> {
  if (devIcon) app.dock?.setIcon(devIcon)
  const data = app.getPath('userData')
  const engine = new EngineClient((done, total) => send('progress', done, total))
  // In tests a pretend paper printer takes the place of the real ones.
  const paper = testFolder ? new VirtualDriver(savedFiles(), { name: 'test-printer', label: 'Test printer', isDefault: false, virtual: false })
    : process.platform === 'win32' ? new WindowsDriver() : new CupsDriver()
  const printers = new Printers([new VirtualDriver(savedFiles()), paper], join(data, 'printers.json'))
  const jobs = new Jobs(join(data, 'jobs'), engine, printers, (job) => send('job', job))
  await jobs.load()
  const titles = new Map<string, string>()
  const open = async (path: string, password?: string): Promise<BookInfo> => {
    if (extname(path).toLowerCase() !== '.pdf') throw new Error('Only PDF files can be opened.')
    const info = await engine.open(path, password)
    titles.set(info.id, info.title)
    return info
  }

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false))
  window = new BrowserWindow({
    width: 1280, height: 840, minWidth: 940, minHeight: 640, show: false, title: 'BetterPrinter', icon: devIcon,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1d2023' : '#dfe5e8',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  window.once('ready-to-show', () => window?.show())
  // Web books live in hidden windows, which would otherwise keep the app running.
  window.on('closed', () => { window = null; app.quit() })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  const webBooks = new WebBooks(session.fromPartition(PARTITION))
  await webBooks.start()
  const renderWeb = async (source: string, edits: WebEdits): Promise<BookInfo> => {
    const { file, outlines, title, blocks } = await webBooks.render(source, edits)
    const info = await engine.open(file, undefined, outlines)
    titles.set(info.id, title)
    return { ...info, title, web: { source, blocks, marks: info.web?.marks ?? [] } }
  }
  const web = new WebCapture(window, join(data, 'web'), (state) => send('web', state),
    (file) => void open(file).then((info) => send('web-book', info), () => undefined))

  handle('openDialog', async () => {
    if (!window) return null
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    return filePaths[0] ? open(filePaths[0]) : null
  })
  handle('openPath', open)
  handle('closeBook', (id: string) => { titles.delete(id); return engine.close(id) })
  handle('page', (id: string, index: number, width: number, edits: BookEdits | null, settings: BookSettings, part?: number) => engine.on('page', id, index, width, edits, settings, part))
  handle('items', (id: string, index: number, edits: BookEdits, settings: BookSettings) => engine.on('items', id, index, edits, settings))
  handle('pages', (id: string, edits: BookEdits, settings: BookSettings) => engine.on('pages', id, edits, settings))
  handle('side', (id: string, edits: BookEdits, settings: BookSettings, sheet: number, face: Face, width: number) => engine.on('side', id, edits, settings, sheet, face, width))

  handle('printers', () => printers.list())
  handle('saveProfile', (printer: string, profile: PrinterProfile) => printers.save(printer, profile))
  handle('printTest', async (printer: string, face: Face) => {
    const folder = await mkdtemp(join(tmpdir(), 'betterprinter-'))
    try {
      const file = join(folder, 'test.pdf')
      await engine.writeTest(face, file)
      await printers.print({ file, printer, title: `BetterPrinter test ${face}s`, blackAndWhite: true }, () => undefined, new AbortController().signal)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })

  handle('jobs', () => jobs.list())
  handle('createJob', (job: NewJob) => jobs.create(job, titles.get(job.bookId) ?? 'Book'))
  handle('sendJob', (id: string, event: JobEvent) => jobs.send(id, event))
  handle('cancelPrint', (id: string) => jobs.cancel(id))
  handle('removeJob', (id: string) => jobs.remove(id))
  handle('jobSide', (id: string, sheet: number, face: Face, width: number) => jobs.side(id, sheet, face, width))
  handle('unlockJob', (id: string, password: string) => jobs.unlock(id, password))
  handle('showFiles', () => shell.openPath(savedFiles()).then(() => undefined))

  handle('webShow', (area: Area) => web.show(area))
  handle('webHide', () => web.hide())
  handle('webGo', (url: string) => web.go(url))
  handle('webBack', () => web.back())
  handle('webPick', (on: boolean) => web.pick(on))
  handle('webRestore', () => web.restore())
  handle('webCapture', async (mode: 'article' | 'page') => renderWeb(await web.capture(mode, webBooks), NO_WEB_EDITS))
  handle('webRender', renderWeb)
  handle('webClose', (source: string) => webBooks.close(source))

  app.on('will-quit', () => engine.stop())
  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

app.on('second-instance', () => { window?.restore(); window?.focus() })
app.on('window-all-closed', () => app.quit())
void app.whenReady().then(start).catch((error: unknown) => {
  dialog.showErrorBox('BetterPrinter could not start', error instanceof Error ? error.message : String(error))
  app.quit()
})
