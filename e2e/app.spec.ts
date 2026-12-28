import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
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

  await bp.print()
  await expect(page.getByRole('heading', { name: 'Put 3 blank sheets in the printer' })).toBeVisible()
  await bp.shot('print-setup')
  await page.getByRole('button', { name: 'Print the fronts' }).click()
  await page.getByRole('button', { name: 'Yes, all good' }).click()
  // Sheets come out with the first one at the bottom, so the last front is on top.
  await expect(page.getByText('pages 8 and 5 are on top')).toBeVisible()
  await expect(page.getByText('The page 5 end goes in first.')).toBeVisible()
  await expect(page.locator('.flip canvas[data-ready]')).toHaveCount(2)
  await bp.shot('flip')
  await page.getByRole('button', { name: 'The stack is in, print the backs' }).click()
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
  await bp.print()
  await bp.page.getByRole('button', { name: 'Print the fronts' }).click()
  // A jammed sheet: only its front prints again.
  await bp.page.getByText('A sheet went wrong').click()
  await bp.page.getByRole('button', { name: 'Sheet 2' }).click()
  await bp.page.getByRole('button', { name: 'Print 1 sheet again' }).click()
  await bp.page.getByRole('button', { name: 'Yes, all good' }).click()
  await expect(bp.page.getByRole('heading', { name: 'Turn the stack over' })).toBeVisible()
  await bp.app.close()

  await bp.start()
  await expect(bp.page.locator('.jobs')).toContainText('Next: turn the stack over')
  await bp.page.getByRole('button', { name: 'Continue' }).click()
  await expect(bp.page.locator('.flip canvas[data-ready]')).toHaveCount(2)
  await bp.page.getByRole('button', { name: 'The stack is in, print the backs' }).click()
  await expect(bp.page.getByRole('heading', { name: 'Are the backs right too?' })).toBeVisible()
  expect(await bp.printed()).toHaveLength(3)

  // Deleting asks first, because the paper is already half printed.
  await bp.page.getByRole('button', { name: 'Stop and continue later' }).click()
  await bp.page.getByRole('button', { name: 'Delete print job english' }).click()
  await bp.page.getByRole('button', { name: 'Keep' }).click()
  await expect(bp.page.getByRole('button', { name: 'Continue' })).toBeVisible()
  await bp.page.getByRole('button', { name: 'Delete print job english' }).click()
  await bp.page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(bp.page.locator('.jobs')).toHaveCount(0)
})

test('PDF: removing a picture closes the gap, undo, restore, erasing', async ({ bp }) => {
  const { page } = bp
  await bp.open('images')
  const pictures = page.getByRole('button', { name: 'Select picture' })
  const below = page.getByRole('button', { name: /^Select text: The press/ }).last()
  await expect(pictures).toHaveCount(2)
  const top = async () => Number(await below.getAttribute('y'))
  const before = await top()
  await pictures.first().click()
  await bp.shot('edit-selected')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(pictures).toHaveCount(1)
  await expect.poll(top).toBeLessThan(before - 150)
  await page.getByLabel('Close the gap when I remove something').uncheck()
  await expect.poll(top).toBeCloseTo(before, 0)
  await page.getByLabel('Close the gap when I remove something').check()
  await expect.poll(top).toBeLessThan(before - 150)
  await page.waitForTimeout(400)
  await bp.shot('edit-gap-closed')
  await page.getByRole('button', { name: 'Restore Picture' }).click()
  await expect(pictures).toHaveCount(2)
  await page.getByLabel('Remove all pictures').check()
  await expect(pictures).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(pictures).toHaveCount(2)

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

test('PDF: a paragraph can be made bigger, bold and centred, and extra pages reach the layout', async ({ bp }) => {
  const { page } = bp
  await bp.open('english')
  const first = page.getByRole('button', { name: /^Select text: The press/ }).first()
  await first.click()
  const tall = async () => Number(await first.getAttribute('height'))
  const before = await tall()
  await page.getByRole('button', { name: 'Size: more' }).click()
  await page.getByRole('button', { name: 'Size: more' }).click()
  await page.getByLabel('Weight').selectOption('Bold')
  await expect.poll(tall).toBeGreaterThan(before * 1.25)
  await page.getByRole('button', { name: /^Select text: Chapter 1/ }).click()
  await page.getByLabel('Alignment').selectOption('Centre')
  await page.waitForTimeout(500)
  await bp.shot('edit-format')
  await first.click()
  await page.getByRole('button', { name: 'Select all text on this page' }).click()
  for (let i = 0; i < 9; i++) await page.getByRole('button', { name: 'Size: more' }).click()
  await expect(page.getByRole('button', { name: 'Page 1 (2)' })).toBeVisible()
  await page.getByRole('button', { name: 'Layout', exact: true }).click()
  await expect(page.locator('figcaption').nth(1)).toContainText('1 (2)')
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
    await expect(page.getByRole('button', { name: /^Select text/ })).toHaveCount(1)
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
  await bp.print('Test printer')
  await expect(page.getByRole('button', { name: 'Print the fronts' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Test printer' }).click()
  await page.getByRole('button', { name: 'Print the first side' }).click()
  await page.getByRole('button', { name: /print the second side/ }).click()
  // Both sides landed on one side: the guide changes and the test starts over.
  await page.getByRole('button', { name: 'A letter and a number on the same side' }).click()
  await page.getByRole('button', { name: 'Print the first side' }).click()
  await expect(page.getByRole('heading', { name: 'Do not turn them over' })).toBeVisible()
  await page.getByRole('button', { name: /print the second side/ }).click()
  await expect(page.getByRole('heading', { name: 'Which number is on top?' })).toBeVisible()
  await bp.shot('printer-test')
  await page.getByRole('button', { name: 'Number 1' }).click()
  await page.getByRole('button', { name: 'B, upside down' }).click()
  await expect(page.getByRole('button', { name: 'Print the fronts' })).toBeEnabled()
  const saved = await page.evaluate(async () => (await window.api.printers()).find((p) => p.name === 'test-printer')?.profile)
  expect(saved).toEqual({ flipBacks: false, reverseBacks: true, reverseStack: true, turnOver: false, edgeMarked: true, tested: true })
})

test('a job stopped in an older version can be continued', async ({ bp }) => {
  await bp.open('english')
  await bp.print()
  await bp.page.getByRole('button', { name: 'Print the fronts' }).click()
  await bp.page.getByRole('button', { name: 'Yes, all good' }).click()
  await expect(bp.page.getByText('The page 5 end goes in first.')).toBeVisible()
  await bp.app.close()
  const jobs = join(bp.folder, 'data', 'jobs')
  const file = join(jobs, (await readdir(jobs))[0], 'job.json')
  const { view, edits } = JSON.parse(await readFile(file, 'utf8'))
  delete view.pageNames
  delete view.profile.edgeMarked
  await writeFile(file, JSON.stringify({ view, edits }))

  await bp.start()
  await bp.page.getByRole('button', { name: 'Continue' }).click()
  await expect(bp.page.getByText('pages 8 and 5 are on top')).toBeVisible()
  // Its fronts were printed for whichever edge the old test was done with.
  await expect(bp.page.getByText('Use the same edge first as in your printer test.')).toBeVisible()
})

test('a printer tested before the sheets marked an edge must be tested again', async ({ bp }) => {
  await bp.app.close()
  await writeFile(join(bp.folder, 'data', 'printers.json'), JSON.stringify({ 'test-printer': { flipBacks: false, reverseBacks: false, turnOver: true, tested: true } }))
  await bp.start()
  await bp.open('english')
  await bp.print('Test printer')
  await expect(bp.page.getByText('The test is new.')).toBeVisible()
  await expect(bp.page.getByRole('button', { name: 'Print the fronts' })).toHaveCount(0)
})

test('an article keeps the spacing of its web page, and page numbers can be added', async ({ bp }) => {
  const words = 'Printing a page well takes a little care with paper, ink and the space around the words. '.repeat(4)
  const bullet = (text: string, depth = 0) => `<ul data-depth="${depth}"><li><p><span>${text}</span></p></li></ul>`
  const server = createServer((_, reply) => {
    reply.setHeader('content-type', 'text/html; charset=utf-8')
    reply.end(`<!doctype html><html lang="en"><title>Spacing</title><style>*{margin:0;padding:0}body{font:16px/1.5 sans-serif;width:640px;margin:auto}
      p{margin-bottom:20px}li p{margin-bottom:4px}ul{padding-left:24px}ul[data-depth="1"]{padding-left:48px}h2{margin:32px 0 12px}</style>
      <article><h1>Spacing</h1>${`<p>${words}</p>`.repeat(5)}<h2>Summary</h2>${['First point', 'Second point', 'Third point'].map((t) => bullet(t)).join('')}${bullet('Nested point', 1)}${bullet('Another nested point', 1)}<p>${words}</p></article></html>`)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    const { page } = bp
    await page.getByLabel('Web address').fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await page.getByRole('button', { name: 'Open page' }).click()
    await expect(page.getByRole('button', { name: 'Make a book' })).toBeEnabled()
    await page.getByRole('button', { name: 'Make a book' }).click()
    await page.waitForSelector('.stage canvas[data-ready]')
    const books = join(bp.folder, 'data', 'web-books')
    const html = await readFile(join(books, (await readdir(books))[0], 'page.html'), 'utf8')
    const gap = (text: string, nth = 0) => Number([...html.matchAll(new RegExp(`margin-top: ([0-9.]+)pt[^>]*>(?:<[^>]+>)*${text}`, 'g'))][nth]?.[1])
    // 4px between bullets and 20px between paragraphs, in 16px text, become the same share of 11.5pt text.
    expect(gap('Second point')).toBeCloseTo((4 / 16) * 11.5, 0)
    expect(gap('Nested point')).toBeCloseTo((4 / 16) * 11.5, 0)
    // The first paragraph touches the title on this page, so look at the second.
    expect(gap('Printing a page', 1)).toBeCloseTo((20 / 16) * 11.5, 0)
    await page.locator('.thumb').last().click()
    await page.waitForTimeout(500)
    await bp.shot('web-bullets')

    await page.getByRole('button', { name: 'Layout', exact: true }).click()
    await page.getByLabel('Page numbers', { exact: true }).selectOption('center')
    await page.getByLabel('First number').fill('7')
    await page.waitForTimeout(900)
    await bp.shot('page-numbers')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('a web book is laid out again after every edit', async ({ bp }) => {
  const words = 'Printing a page well takes a little care with paper, ink and the space around the words. '.repeat(5)
  const server = createServer((request, reply) => {
    if (request.url === '/p.svg') { reply.setHeader('content-type', 'image/svg+xml'); reply.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#789"/></svg>'); return }
    reply.setHeader('content-type', 'text/html; charset=utf-8')
    reply.end(`<!doctype html><html lang="en"><title>Notes</title><style>body{font:16px/1.5 serif;width:640px;margin:auto}
      .t{font-size:0;line-height:0;margin:0 0 20px}.t span{font-size:16px;line-height:24px}
      .note{position:relative;padding-left:40px}.note a{position:absolute;left:0}</style>
      <article><h1>Notes</h1>${Array.from({ length: 9 }, (_, i) => `<p class="t"><span>Paragraph ${i + 1}. ${words}</span></p>`).join('')}<p><img src="/p.svg" width="400" height="300"></p>
      <h2>Footnotes</h2><section class="note"><a href="#x">[0]</a><p class="t"><span>They fixed it since. ${words}</span></p></section><section class="note"><a href="#y">[1]</a><p class="t"><span>Second note. ${words}</span></p></section></article></html>`)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    const { page } = bp
    await page.getByLabel('Web address').fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    await page.getByRole('button', { name: 'Open page' }).click()
    await expect(page.getByRole('button', { name: 'Make a book' })).toBeEnabled()
    await page.getByRole('button', { name: 'Make a book' }).click()
    await page.waitForSelector('.stage canvas[data-ready]')
    const thumbs = page.locator('.thumb')
    const pages = await thumbs.count()
    expect(pages).toBeGreaterThan(2)

    // The footnote number and its text are one item and share a line.
    await thumbs.last().click()
    const note = page.getByRole('button', { name: /^Select text: \[1\] ?Second note/ })
    await page.waitForTimeout(400)
    await bp.shot('web-footnotes')
    await expect(note).toHaveCount(1)
    // The end of the note before it, carried over from the page before, is an item of its own.
    await expect(page.getByRole('button', { name: /^Select text/ })).toHaveCount(2)

    // Removing a paragraph pulls the text of later pages forward.
    await thumbs.first().click()
    const item = (n: number) => page.getByRole('button', { name: new RegExp(`^Select text: Paragraph ${n}\\.`) })
    await expect(item(1)).toHaveCount(1)
    const place = Number(await item(1).getAttribute('y'))
    await item(1).click()
    await page.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(item(1)).toHaveCount(0)
    await expect.poll(async () => Math.abs(Number(await item(2).getAttribute('y')) - place)).toBeLessThan(3)
    await page.getByRole('button', { name: 'Restore Paragraph 1' }).click()
    await expect(item(1)).toHaveCount(1)

    // Size, weight and similar blocks.
    await item(1).click()
    const tall = async () => Number(await item(1).getAttribute('height'))
    const before = await tall()
    await page.getByRole('button', { name: 'Size: less' }).click()
    await expect.poll(tall).toBeLessThan(before * 0.95)
    await page.getByLabel('Weight').selectOption('Bold')
    await page.getByRole('button', { name: 'Select all paragraphs' }).click()
    await expect(page.getByText(/items selected/)).toBeVisible()
    await page.waitForTimeout(500)
    await bp.shot('web-format')

    // The text size of the whole book changes the pages you see.
    const slider = page.getByRole('slider')
    await slider.fill('0.6')
    await expect.poll(() => thumbs.count()).toBeLessThan(pages)
    await page.waitForTimeout(500)
    await bp.shot('web-small-text')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => thumbs.count()).toBeGreaterThanOrEqual(pages - 1)
    await page.getByLabel('Remove all pictures').check()
    await expect(page.getByRole('button', { name: /^Restore Picture/ })).toHaveCount(1)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('the app has its own icon before it is packaged', async ({ bp }) => {
  const icon = await bp.app.evaluate(({ app, nativeImage }, platform) => {
    const file = `${app.getAppPath()}/build/${platform === 'darwin' ? 'icon-dock' : 'icon'}.png`
    return { packaged: app.isPackaged, size: nativeImage.createFromPath(file).getSize() }
  }, process.platform)
  if (!icon.packaged) expect(icon.size.width).toBeGreaterThanOrEqual(512)
})

test('PDF: removing the photo closes the gap on a page with a frame around it', async ({ bp }) => {
  const { page } = bp
  await bp.open('framed')
  const after = page.getByRole('button', { name: /^Select text: First after/ })
  const top = async () => Number(await after.getAttribute('y'))
  const before = await top()
  await page.getByRole('button', { name: 'Select picture' }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect.poll(top).toBeLessThan(before - 100)
})
