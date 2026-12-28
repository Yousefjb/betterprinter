// Draws the app icon. Run with: npx electron scripts/make-icon.mjs
import { app, BrowserWindow } from 'electron'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<rect x="92" y="92" width="840" height="840" rx="190" fill="#00647d"/>
<path d="M512 330 226 262v432l286 78z" fill="#fff"/><path d="M512 330l286-68v432l-286 78z" fill="#cfe3e9"/>
<g stroke="#00647d" stroke-width="26" stroke-linecap="round"><path d="M288 384l160 38M288 468l160 38M288 552l100 24"/><path d="M736 384l-160 38M736 468l-160 38M736 552l-100 24"/></g></svg>`

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1024, height: 1024, useContentSize: true, frame: false, transparent: true, webPreferences: { offscreen: true } })
  await win.loadURL(`data:text/html,${encodeURIComponent(`<body style="margin:0;background:transparent">${svg}`)}`)
  await new Promise((done) => setTimeout(done, 200))
  await writeFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.png'), (await win.webContents.capturePage()).resize({ width: 1024, height: 1024 }).toPNG())
  app.quit()
})
