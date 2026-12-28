import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api, Channel, Envelope } from '../shared/api'

const call = (channel: Channel) => async (...args: unknown[]): Promise<unknown> => {
  const reply = (await ipcRenderer.invoke(channel, ...args)) as Envelope
  // Only plain data crosses the bridge, so the error name travels inside the message object.
  if ('error' in reply) throw Object.assign(new Error(reply.error.message), { name: reply.error.name })
  return reply.value
}
const listen = (channel: string) => (listener: (...args: never[]) => void): (() => void) => {
  const handler = (_: unknown, ...args: unknown[]): void => listener(...(args as never[]))
  ipcRenderer.on(channel, handler)
  return () => { ipcRenderer.off(channel, handler) }
}

const channels: Channel[] = ['openDialog', 'openPath', 'closeBook', 'page', 'items', 'pages', 'side', 'printers', 'saveProfile', 'printTest',
  'jobs', 'createJob', 'sendJob', 'cancelPrint', 'removeJob', 'jobSide', 'unlockJob', 'showFiles',
  'webShow', 'webHide', 'webGo', 'webBack', 'webPick', 'webRestore', 'webCapture', 'webRender', 'webClose']

contextBridge.exposeInMainWorld('api', {
  ...Object.fromEntries(channels.map((c) => [c, call(c)])),
  pathOf: (file: File) => webUtils.getPathForFile(file),
  onJob: listen('job'),
  onProgress: listen('progress'),
  onWeb: listen('web'),
  onWebBook: listen('web-book')
} as unknown as Api)
