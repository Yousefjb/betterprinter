import { expect, test } from 'vitest'
import { jobOptions, parseOptions, statusMessage } from '../src/main/printing/cups'

const EPSON = `EPIJ_Size/Paper Size: *1 74
EPIJ_Ink_/Grayscale: *1 0
ColorModel/ColorModel: *RGB Mono
EPIJ_BSSv/Skip Blank Page: *0 1`

test('Epson L3250: black ink only, blank sides kept, never scaled', () => {
  const options = jobOptions(parseOptions(EPSON), true)
  expect(options).toEqual(expect.arrayContaining(['media=A4', 'sides=one-sided', 'print-scaling=none', 'ColorModel=Mono', 'EPIJ_Ink_=0', 'EPIJ_BSSv=0']))
  expect(jobOptions(parseOptions(EPSON), false).join(' ')).not.toMatch(/Mono|EPIJ_Ink_/)
})

test('sheets are printed first to last, even when the driver prefers the opposite', () => {
  expect(jobOptions([], true)).toContain('outputorder=normal')
  expect(jobOptions(parseOptions(EPSON), false)).toContain('outputorder=normal')
})

test('options a printer does not have are left out', () => {
  expect(jobOptions(parseOptions('Duplex/2-Sided: *None DuplexNoTumble'), true).join(' ')).not.toMatch(/ColorModel|EPIJ/)
})

test('printer problems are explained', () => {
  expect(statusMessage('printer X now printing\n\tAlerts: media-empty-error')).toMatch(/out of paper/)
  expect(statusMessage('printer X now printing\n\tAlerts: none')).toBe('Printing…')
})
