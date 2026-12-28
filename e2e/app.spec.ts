import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from './app'

test('a 10-page English book from file to finished job', async ({ bp }) => {
  const { page } = bp
  await bp.shot('home')
  await bp.open('english')
  await bp.shot('edit')
  await page.getByRole('button', { name: 'Layout', exact: true }).click()
  await expect(page.locator('.summary')).toContainText('10 pages on 3 sheets of A4, with 2 blank pages')
  await expect(page.locator('figcaption').first()).toContainText('blank | 1')
  await page.waitForSelector('.sheets canvas[data-ready]')
  await expect(page.locator('.sheets canvas[data-ready]')).toHaveCount(6)
  await bp.shot('layout')

  await page.getByRole('button', { name: 'Print', exact: true }).click()
  await bp.shot('print-setup')
  await page.getByLabel('Printer').selectOption({ label: 'Save as PDF files (no paper)' })
  await page.getByRole('button', { name: 'Prepare print job' }).click()
  await page.getByRole('button', { name: 'Print fronts' }).click()
  await page.getByRole('button', { name: 'Yes, all good' }).click()
  await page.waitForTimeout(300)
  await bp.shot('flip')
  await page.getByRole('button', { name: 'The stack is in, print backs' }).click()
  await page.getByRole('button', { name: 'Yes, finish' }).click()
  await expect(page.getByRole('heading', { name: 'All 3 sheets are saved' })).toBeVisible()
  await bp.shot('done')
  expect(await bp.printed()).toEqual(['001 english - round 1 fronts.pdf', '002 english - round 1 backs.pdf'])
})

test('an Arabic book opens right to left', async ({ bp }) => {
  await bp.open('arabic')
  await bp.page.getByRole('button', { name: 'Layout', exact: true }).click()
  await expect(bp.page.locator('figcaption').first()).toContainText('1 | blank')
  await expect(bp.page.getByRole('button', { name: 'Right to left (Arabic)' })).toHaveAttribute('aria-pressed', 'true')
  await bp.page.getByRole('radio', { name: /Cut and stack/ }).check()
  await expect(bp.page.locator('figcaption').first()).toContainText('7 | 1')
  await bp.page.waitForSelector('.sheets canvas[data-ready]')
  await bp.page.waitForTimeout(500)
  await bp.shot('layout-arabic')
})

test('stopping before the flip and coming back after a restart', async ({ bp }) => {
  await bp.open('english')
  await bp.page.getByRole('button', { name: 'Print', exact: true }).click()
  await bp.page.getByLabel('Printer').selectOption({ label: 'Save as PDF files (no paper)' })
  await bp.page.getByRole('button', { name: 'Prepare print job' }).click()
  await bp.page.getByRole('button', { name: 'Print fronts' }).click()
  // A jammed sheet: only its front prints again.
  await bp.page.getByText('A sheet went wrong').click()
  await bp.page.getByRole('button', { name: 'Sheet 2' }).click()
  await bp.page.getByRole('button', { name: 'Print 1 sheet again' }).click()
  await bp.page.getByRole('button', { name: 'Yes, all good' }).click()
  await expect(bp.page.getByRole('heading', { name: 'Flip the stack' })).toBeVisible()
  await bp.app.close()

  await bp.start()
  await expect(bp.page.locator('.jobs')).toContainText('Fronts done, round 1 of 1')
  await bp.page.getByRole('button', { name: 'Continue' }).click()
  await bp.page.getByRole('button', { name: 'The stack is in, print backs' }).click()
  await expect(bp.page.getByRole('heading', { name: 'Are the backs right too?' })).toBeVisible()
  expect(await bp.printed()).toHaveLength(3)
})

test('removing a picture, undo, erasing, page list', async ({ bp }) => {
  const { page } = bp
  await bp.open('images')
  const pictures = page.getByRole('button', { name: 'Select picture' })
  await expect(pictures).toHaveCount(2)
  await pictures.first().click()
  await bp.shot('edit-selected')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(pictures).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Restore picture' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(pictures).toHaveCount(2)
  await page.getByLabel('Remove all pictures').check()
  await expect(page.getByRole('button', { name: 'Restore picture' })).toHaveCount(2)
  await page.waitForTimeout(500)
  await bp.shot('edit-no-pictures')

  await page.getByRole('button', { name: 'Erase an area' }).click()
  const box = (await page.locator('.overlay').boundingBox())!
  await page.mouse.move(box.x + 60, box.y + 60)
  await page.mouse.down()
  await page.mouse.move(box.x + 200, box.y + 160, { steps: 4 })
  await page.mouse.up()
  const erased = page.getByRole('button', { name: 'Bring back erased area' })
  await expect(erased).toHaveCount(1)
  await erased.click()
  await expect(erased).toHaveCount(0)
})

test('choosing pages by number', async ({ bp }) => {
  await bp.open('english')
  const list = bp.page.getByLabel('Pages to print')
  await list.fill('2-4, 9')
  await list.press('Enter')
  await expect(bp.page.locator('.thumb')).toHaveCount(4)
  await bp.page.getByRole('button', { name: 'Restore 6 deleted pages' }).click()
  await expect(bp.page.locator('.thumb')).toHaveCount(10)
  await list.fill('5-99')
  await list.press('Enter')
  await expect(bp.page.getByText('Use numbers from 1 to 10')).toBeVisible()
})

test('a web article becomes a book', async ({ bp }) => {
  const text = 'هذه فقرة طويلة من مقال عربي نريد طباعته في كتاب صغير يسهل حمله وقراءته بعيدا عن الشاشة. '.repeat(12)
  const server = createServer((_, reply) => {
    reply.setHeader('content-type', 'text/html; charset=utf-8')
    reply.end(`<!doctype html><html lang="ar" dir="rtl"><title>مقال للطباعة</title><body><nav style="position:fixed;top:0">MENU MENU</nav>
      <article><h1>مقال للطباعة</h1>${`<p>${text}</p>`.repeat(8)}<pre style="background:#111;color:#eee">print("hello")</pre><p id="ad">${text}</p></article></body></html>`)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = `127.0.0.1:${(server.address() as AddressInfo).port}/article`
  try {
    const { page } = bp
    await page.getByLabel('Web address').fill(`http://${address}`)
    await page.getByRole('button', { name: 'Open page' }).click()
    await expect(page.getByRole('button', { name: 'Make a book' })).toBeEnabled()
    // The web page is a separate native view, which a normal screenshot leaves out.
    const shown = await bp.app.evaluate(({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children.at(-1) as Electron.WebContentsView
      return { url: view.webContents.getURL(), ...view.getBounds() }
    })
    expect(shown.url).toContain('/article')
    expect(shown.width).toBeGreaterThan(500)
    await page.getByRole('button', { name: 'Make a book' }).click()
    await page.waitForSelector('.stage canvas[data-ready]')
    await bp.shot('web-book')
    await expect(page.locator('.book-title')).toHaveText('مقال للطباعة')
    expect(await page.locator('.thumb').count()).toBeGreaterThan(1)
    await page.getByRole('button', { name: 'Layout', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Right to left (Arabic)' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('hiding part of a web page, then printing the full page', async ({ bp }) => {
  const server = createServer((_, reply) => {
    reply.setHeader('content-type', 'text/html; charset=utf-8')
    reply.end('<!doctype html><title>Full page</title><style>*{margin:0}</style><h2 id="ad" style="height:80px">BUYNOW</h2><p style="height:200px">KEEPTHIS</p>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    const { page } = bp
    await page.getByLabel('Web address').fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await page.getByRole('button', { name: 'Open page' }).click()
    await expect(page.getByRole('button', { name: 'Make a book' })).toBeEnabled()
    await page.getByRole('button', { name: 'Click to hide' }).click()
    await expect(page.getByRole('button', { name: 'Stop hiding' })).toBeVisible()
    await bp.app.evaluate(({ BrowserWindow }) => {
      const web = (BrowserWindow.getAllWindows()[0].contentView.children.at(-1) as Electron.WebContentsView).webContents
      const at = { x: 40, y: 30 }
      web.sendInputEvent({ type: 'mouseMove', ...at })
      web.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at })
      web.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at })
    })
    const text = () => bp.app.evaluate(({ BrowserWindow }) =>
      (BrowserWindow.getAllWindows()[0].contentView.children.at(-1) as Electron.WebContentsView).webContents.executeJavaScript('document.body.innerText') as Promise<string>)
    await expect.poll(text).not.toContain('BUYNOW')
    expect(await text()).toContain('KEEPTHIS')
    await page.getByRole('radio', { name: /Full page/ }).check()
    await page.getByRole('button', { name: 'Make a book' }).click()
    await page.waitForSelector('.stage canvas[data-ready]')
    await expect(page.getByRole('button', { name: 'Select text' })).toHaveCount(1)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('a new printer must be tested, and the answers are remembered', async ({ bp }) => {
  const { page } = bp
  await page.emulateMedia({ colorScheme: 'dark' })
  await bp.open('code')
  await bp.shot('edit-dark')
  await page.getByRole('button', { name: 'Print', exact: true }).click()
  await page.getByLabel('Printer').selectOption({ label: 'Test printer' })
  await expect(page.getByRole('button', { name: 'Prepare print job' })).toBeDisabled()
  await page.getByRole('button', { name: 'Test printer' }).click()
  await page.getByRole('button', { name: 'Print 2 test fronts' }).click()
  await page.getByRole('button', { name: 'Print 2 test backs' }).click()
  // Both sides landed on one side: the guide changes and the test starts over.
  await page.getByRole('button', { name: /The back is empty/ }).click()
  await page.getByRole('button', { name: 'Print 2 test fronts' }).click()
  await expect(page.getByText('Do not turn it over')).toBeVisible()
  await page.getByRole('button', { name: 'Print 2 test backs' }).click()
  await bp.shot('printer-test')
  await page.getByRole('button', { name: 'Down' }).click()
  await page.getByRole('button', { name: 'BACK 2' }).click()
  await expect(page.getByText('This printer has been tested.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Prepare print job' })).toBeEnabled()
  const saved = await page.evaluate(async () => (await window.api.printers()).find((p) => p.name === 'test-printer')?.profile)
  expect(saved).toEqual({ flipBacks: false, reverseBacks: true, turnOver: false, tested: true })
})
