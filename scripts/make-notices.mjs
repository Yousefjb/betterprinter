// Collects the licences of everything that ships inside the app into build/THIRD-PARTY.txt. Runs as part of `pnpm dist`.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shipped = ['@embedpdf/pdfium', '@cantoo/pdf-lib', '@mozilla/readability', 'pdf-to-printer', 'react', 'react-dom', 'zustand']

const parts = [`BetterPrinter includes the following software. Electron's own notices are in the files next to the app.

SumatraPDF 3.4.6 (Windows version only)
Printing on Windows runs SumatraPDF as a separate, unchanged program. It is licensed under the GNU General
Public License, version 3, included as SumatraPDF-GPL-3.0.txt.
Source code: https://github.com/sumatrapdfreader/sumatrapdf/tree/3.4.6rel`]

for (const name of shipped) {
  const folder = join(root, 'node_modules', name)
  const { version, license } = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))
  const files = (await readdir(folder)).filter((f) => /^(licen[cs]e|notice)/i.test(f)).sort()
  const texts = await Promise.all(files.map((f) => readFile(join(folder, f), 'utf8')))
  parts.push(`${name} ${version} (${license})\n\n${texts.join('\n\n').trim() || `Licensed under the ${license} licence.`}`)
}
await writeFile(join(root, 'build', 'THIRD-PARTY.txt'), parts.join(`\n\n${'='.repeat(80)}\n\n`) + '\n')
console.log(`Collected the licences of ${shipped.length + 1} programs.`)
