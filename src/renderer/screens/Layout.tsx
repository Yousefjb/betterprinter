import { useDeferredValue, useMemo } from 'react'
import { AUTO_GROUP_SHEETS, MAX_SINGLE_STACK, impose, type BlankPlacement, type Side } from '../../core/imposition'
import { SPREAD, type Face } from '../../core/layout'
import { pageKey } from '../../core/pageKey'
import { pageLabel } from '../../core/pageList'
import type { PageNumbers } from '../../core/pageNumbers'
import type { BookInfo } from '../../shared/types'
import { Picture } from '../Picture'
import { useBookPages } from '../bookPages'
import { useApp } from '../store'

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export function Layout({ book }: { book: BookInfo }) {
  const { edits, settings, set, go, progress } = useApp()
  const steady = useDeferredValue(settings)
  const pages = useBookPages(book, edits, settings)
  const sheets = useMemo(() => impose(pages.length, settings), [pages, settings])
  const blanks = sheets.length * 4 - pages.length
  const groups = sheets.length ? sheets[sheets.length - 1].group + 1 : 0
  const booklet = settings.binding === 'booklet'
  const numbers = settings.pageNumbers
  const setNumbers = (change: Partial<PageNumbers>): void => set({ pageNumbers: { ...numbers, ...change } })
  // Any change to any page can move the shared margins, so the previews depend on all of them.
  const version = useMemo(() => edits.order.map((p) => pageKey(p, edits, steady)).join() + JSON.stringify(steady), [edits, steady])
  const pageNumber = (n: number | null): string => (n === null ? 'blank' : pageLabel(pages[n]))
  const describe = ({ left, right }: Side): string => `${pageNumber(left)} | ${pageNumber(right)}`

  return (
    <main className="split">
      <aside className="panel">
        <fieldset>
          <legend>Binding</legend>
          <label className="choice"><input type="radio" name="binding" checked={booklet} onChange={() => set({ binding: 'booklet' })} /><span>Fold<small>Fold the sheets in half and staple, sew or glue the fold.</small></span></label>
          <label className="choice"><input type="radio" name="binding" checked={!booklet} onChange={() => set({ binding: 'cut-stack' })} /><span>Cut and stack<small>Cut the sheets down the middle, stack the halves, then glue, punch or spiral-bind.</small></span></label>
        </fieldset>
        <fieldset>
          <legend>Reading direction</legend>
          <div className="row" role="group" aria-label="Reading direction">
            <button aria-pressed={settings.direction === 'ltr'} onClick={() => set({ direction: 'ltr' })}>Left to right</button>
            <button aria-pressed={settings.direction === 'rtl'} onClick={() => set({ direction: 'rtl' })}>Right to left (Arabic)</button>
          </div>
        </fieldset>
        {booklet && (
          <label className="field">Sheets folded together
            <select value={settings.sheetsPerGroup} onChange={(e) => set({ sheetsPerGroup: e.target.value === 'auto' ? 'auto' : Number(e.target.value) })}>
              <option value="auto">Automatic</option>
              {[1, 2, 3, 4, 5, 6, 8, 10, 15].map((n) => <option key={n} value={n}>{count(n, 'sheet')} ({n * 4} pages)</option>)}
              <option value={9999}>The whole book</option>
            </select>
            <small>Automatic folds books over {MAX_SINGLE_STACK} sheets in groups of about {AUTO_GROUP_SHEETS}.</small>
          </label>
        )}
        <label className="field">Blank pages
          <select value={settings.blanks} onChange={(e) => set({ blanks: e.target.value as BlankPlacement })}>
            <option value="end">At the end</option>
            <option value="before-last">Before the last page</option>
            {booklet && <option value="middle">In the middle fold</option>}
          </select>
        </label>
        <fieldset>
          <legend>Margins</legend>
          <label className="switch"><input type="checkbox" checked={settings.trimMargins} onChange={(e) => set({ trimMargins: e.target.checked })} />Trim white margins to enlarge the text</label>
          {([['outerMm', 'Outside', 4], ['spineMm', booklet ? 'Fold side' : 'Bound side', 4]] as const).map(([key, label, min]) => (
            <label className="field" key={key}>{label}: {settings.margins[key]} mm
              <input type="range" min={min} max={25} value={settings.margins[key]} onChange={(e) => set({ margins: { ...settings.margins, [key]: Number(e.target.value) } })} />
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Page numbers</legend>
          <select aria-label="Page numbers" value={numbers.position} onChange={(e) => setNumbers({ position: e.target.value as PageNumbers['position'] })}>
            <option value="none">None</option>
            <option value="center">Bottom centre</option>
            <option value="outside">Bottom outside corner</option>
          </select>
          {numbers.position !== 'none' && <>
            <label className="field">First number
              <input type="number" min={1} max={9999} value={numbers.first} onChange={(e) => setNumbers({ first: Math.min(9999, Math.max(1, Math.floor(Number(e.target.value)) || 1)) })} />
            </label>
            <label className="switch"><input type="checkbox" checked={numbers.skipFirst} onChange={(e) => setNumbers({ skipFirst: e.target.checked })} />No number on the first page</label>
            {settings.direction === 'rtl' && <label className="switch"><input type="checkbox" checked={numbers.arabicDigits} onChange={(e) => setNumbers({ arabicDigits: e.target.checked })} />Use Arabic digits (١٢٣)</label>}
          </>}
        </fieldset>
        <button className="primary" onClick={() => go('print')}>Continue to print</button>
      </aside>
      <section className="sheets">
        <p className="summary" role="status">
          <strong>{count(pages.length, 'page')}</strong> on <strong>{count(sheets.length, 'sheet')} of A4</strong>
          {blanks > 0 && `, with ${count(blanks, 'blank page')}`}{booklet && groups > 1 && `, folded in ${groups} groups`}.
          {progress && <span className="muted"> Measuring page {progress[0]} of {progress[1]}…</span>}
        </p>
        <ol>
          {sheets.map((sheet, i) => (
            <li key={sheet.index}>
              {booklet && groups > 1 && sheet.group !== sheets[i - 1]?.group && <h2>Group {sheet.group + 1}</h2>}
              <div className="sheet">
                {(['front', 'back'] as Face[]).map((face) => (
                  <figure key={face}>
                    <Picture name={`${version} ${sheet.index} ${face}`} ratio={SPREAD.width / SPREAD.height} label={`Sheet ${sheet.index + 1} ${face}: ${describe(sheet[face])}`}
                      load={(width) => window.api.side(book.id, edits, steady, sheet.index, face, width)} />
                    <figcaption>Sheet {sheet.index + 1} {face}<span>{describe(sheet[face])}</span></figcaption>
                  </figure>
                ))}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </main>
  )
}
