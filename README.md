# BetterPrinter

[![Build](https://github.com/Yousefjb/betterprinter/actions/workflows/build.yml/badge.svg)](https://github.com/Yousefjb/betterprinter/actions/workflows/build.yml)

Prints PDF books and web pages as real books on an A4 printer that only prints one side.
It puts two pages on each side of the paper, prints the fronts, shows you how to flip the stack, then prints the backs.

- Folded booklets, or sheets cut in half and stacked
- English (left to right) and Arabic (right to left) books
- Remove pictures, paragraphs and pages, erase areas, crop. The rest of the page closes up.
- Change the size, weight, slant, alignment and spacing of any paragraph, without changing its words
- Page numbers, with ١٢٣ digits for Arabic books
- Saves ink: dark backgrounds and code blocks print white with black text
- Print jobs can be stopped and continued later

## Get it

Download the file for your computer from the [Releases](https://github.com/Yousefjb/betterprinter/releases) page.

| Computer | File |
|---|---|
| Mac with Apple silicon (M1 or newer) | `BetterPrinter-…-mac-arm64.dmg` |
| Mac with an Intel processor | `BetterPrinter-…-mac-x64.dmg` |
| Windows | `BetterPrinter-…-windows-setup.exe` |

The app is not signed with a paid certificate, so your computer warns you the first time. On a Mac, try to open it once, then allow it under **System Settings > Privacy & Security**. On Windows, choose **More info > Run anyway**.

It has been used with a real printer on a Mac only. If you try it on Windows, start with the 2-sheet printer test in the app.

## Run it

```bash
pnpm install
pnpm dev
```

## Test it

```bash
pnpm typecheck
pnpm test        # page order, PDF engine, ink saver
pnpm test:e2e    # the whole app, with a pretend printer
```

The app tests never use a real printer. Pictures of the results are saved in `tests/output`.
`pnpm samples` rebuilds the sample PDFs in `tests/samples`, using this computer's fonts.

## Build installers

```bash
pnpm dist
```

This builds for the computer you are on. On GitHub, every push to `main` runs all tests and builds the Mac and Windows installers (`.github/workflows/build.yml`).

To publish a new version, commit your work, then run:

```bash
pnpm version minor
```

```bash
git push --follow-tags
```

The first command raises the version number and tags it. The tag makes GitHub publish the installers on the Releases page once all tests pass.

## Where things are

| Folder | What it does |
|---|---|
| `src/core` | Page order, sheet layout and the print-flip-print steps. No PDF or screen code. |
| `src/engine` | Reads, cleans and writes PDFs with PDFium, in its own process |
| `src/main` | Windows, printers, saved jobs, web pages |
| `src/renderer` | Screens |
| `docs` | The [website](https://yousefjb.github.io/betterprinter/). GitHub publishes it after every push to `main`. |

## Good to know

- A web book keeps its page open in a hidden window (`webBook.ts`) and prints it again after every edit, so text flows from page to page.
- A PDF has no such source. `relayout.ts` moves pieces of the original page instead, so letters are never redrawn and Arabic stays joined. Text moves up within its page, not from the next one.
- To know which paragraph was clicked, a web book is also printed with every block outlined in its own colour (`webPositions.ts`).
- PDFium drops colour changes inside grouped objects when saving. `PdfPage.ungroup` moves objects out of groups first.
- PDFium reports gradients as plain white. `inkSaver.ts` looks at the drawn page to tell them apart.
- macOS prints the last page first on printers that ask for it, such as Epson's. `cups.ts` turns that off, so that `printOrder` alone decides the order, from what the printer test learned.
- The backs only line up if the right edge of the stack goes in first. The printer test marks that edge on its sheets, and the flip guide names the page at that end. `printerTest.ts` turns the answers into settings, and `tests/print-order.test.ts` tries them on 16 simulated printers.
- After cleaning a page, `keepsContent` checks that nothing vanished. If something did, the page prints as a 360 dpi picture instead.
