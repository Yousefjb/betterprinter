import { useCallback, useEffect, useMemo, useState } from 'react'
import { batches, impose, printOrder } from '../../core/imposition'
import { sheetsToPrint, type JobEvent } from '../../core/job'
import { formatPages } from '../../core/pageList'
import type { JobView, Printer } from '../../shared/api'
import { FlipGuide } from '../FlipGuide'
import { PrinterTest } from '../PrinterTest'
import { useBookPages } from '../bookPages'
import { attempt, useApp } from '../store'

const sheetsText = (n: number): string => `${n} ${n === 1 ? 'sheet' : 'sheets'}`

export function Print() {
  const { job: id, jobs } = useApp()
  const job = jobs.find((j) => j.id === id)
  return <main className="print">{job ? <Guide job={job} /> : <Setup />}</main>
}

function Setup() {
  const { book, edits, settings, set } = useApp()
  const [printers, setPrinters] = useState<Printer[] | null>(null)
  const [name, setName] = useState('')
  const [testing, setTesting] = useState(false)
  const booklet = settings.binding === 'booklet'
  const [perRound, setPerRound] = useState(booklet ? 5 : 10)

  const load = useCallback(() => attempt(async () => {
    const found = await window.api.printers()
    setPrinters(found)
    setName((current) => (found.some((p) => p.name === current) ? current : (found.find((p) => p.isDefault) ?? found.find((p) => !p.virtual) ?? found[0])?.name ?? ''))
  }), [])
  useEffect(load, [load])

  const pages = useBookPages(book, edits, settings)
  const sheets = useMemo(() => impose(pages.length, settings), [pages, settings])
  const rounds = useMemo(() => batches(sheets, settings.binding, perRound), [sheets, settings.binding, perRound])
  const printer = printers?.find((p) => p.name === name)
  if (!book) return null
  if (testing && printer) return <PrinterTest printer={printer} onCancel={() => setTesting(false)} onDone={() => { setTesting(false); load() }} />

  return (
    <section className="guide">
      <h1>Print {sheetsText(sheets.length)}</h1>
      <label className="field">Printer
        <select value={name} disabled={!printers} onChange={(e) => setName(e.target.value)}>
          {!printers && <option value="">Looking for printers…</option>}
          {printers?.map((p) => <option key={p.name} value={p.name}>{p.label}</option>)}
        </select>
      </label>
      {printer && !printer.virtual && (printer.profile.tested
        ? <p className="muted">This printer has been tested. <button className="link" onClick={() => setTesting(true)}>Test again</button></p>
        : <div className="notice"><span>Test this printer first, so the back of each sheet lines up with its front.</span><button onClick={() => setTesting(true)}>Test printer</button></div>)}
      <label className="switch"><input type="checkbox" checked={settings.blackAndWhite} onChange={(e) => set({ blackAndWhite: e.target.checked })} />Black and white</label>
      <label className="field">Sheets in each round
        <select value={perRound} onChange={(e) => setPerRound(Number(e.target.value))}>
          {[1, 5, 10, 15, 20, 30, 50].map((n) => <option key={n} value={n}>{booklet ? `About ${n}` : n}</option>)}
        </select>
        <small>{rounds.length === 1 ? 'You flip the stack once.' : `${rounds.length} rounds, so you flip a stack ${rounds.length} times. Small rounds waste less paper if something goes wrong.`}</small>
      </label>
      <button className="primary" disabled={!printer || !sheets.length || (!printer.virtual && !printer.profile.tested)} onClick={() => attempt(async () => {
        const job = await window.api.createJob({ bookId: book.id, edits, settings, printer: name, sheetsPerRound: perRound })
        useApp.setState((s) => ({ jobs: [job, ...s.jobs], job: job.id }))
      })}>Prepare print job</button>
    </section>
  )
}

function Guide({ job }: { job: JobView }) {
  const { state, rounds } = job
  const go = useApp((s) => s.go)
  const sheets = sheetsToPrint(state, rounds[state.round])
  // People find a bad sheet by counting them as they came out.
  const printed = printOrder(sheets, 'front', job.profile)
  const send = (event: JobEvent): void => attempt(() => window.api.sendJob(job.id, event))
  const round = rounds.length > 1 ? `Round ${state.round + 1} of ${rounds.length}` : 'One round'
  const label = state.redo ? `${round}: printing ${sheetsText(sheets.length)} again` : round

  return (
    <section className="guide">
      <p className="muted" role="status">{state.phase === 'done' ? job.printerLabel : `${label} · ${job.printerLabel}`}</p>
      {state.phase !== 'done' && <progress value={state.round * 2 + (/flip|back/.test(state.phase) ? 1 : 0)} max={rounds.length * 2} aria-label="Job progress" />}
      {job.error && !job.needsPassword && <p className="notice bad" role="alert">{job.error}</p>}
      {job.needsPassword && (
        <form className="notice" onSubmit={(e) => {
          e.preventDefault()
          const password = new FormData(e.currentTarget).get('password') as string
          attempt(() => window.api.unlockJob(job.id, password))
        }}>
          <label>This book has a password. Type it to continue: <input name="password" type="password" required /></label><button className="primary">Unlock</button>
        </form>
      )}

      {state.phase === 'ready' && <>
        <h1>Put {sheetsText(sheets.length)} of blank A4 in the printer</h1>
        <p>{sheets.length === 1 ? 'Its front prints first.' : 'The fronts print first.'} Then you flip the stack.</p>
        <button className="primary" onClick={() => send({ type: 'start' })}>Print fronts</button>
      </>}

      {(state.phase === 'printing-fronts' || state.phase === 'printing-backs') && <>
        <h1>{state.phase === 'printing-fronts' ? 'Printing the fronts' : 'Printing the backs'}</h1>
        <p role="status">{job.status}</p>
        <button onClick={() => void window.api.cancelPrint(job.id)}>Cancel</button>
      </>}

      {state.phase === 'check-fronts' && <>
        <h1>Did {sheetsText(sheets.length)} come out clean?</h1>
        <p>Wait until the printer stops. If a sheet jammed, print its front again and put it back in its place in the stack.</p>
        <button className="primary" onClick={() => send({ type: 'good' })}>Yes, all good</button>
        <Redo sheets={printed} face="front" onRedo={(chosen) => send({ type: 'redo', sheets: chosen })} />
      </>}

      {state.phase === 'flip' && <>
        <h1>Flip the stack</h1>
        <FlipGuide profile={job.profile} />
        <button className="primary" onClick={() => send({ type: 'flipped' })}>The stack is in, print backs</button>
      </>}

      {state.phase === 'check-backs' && <>
        <h1>Are the backs right too?</h1>
        <p>Wait until the printer stops, then put this stack aside, in order.</p>
        <button className="primary" onClick={() => send({ type: 'good' })}>{state.round + 1 < rounds.length ? 'Yes, next round' : 'Yes, finish'}</button>
        <Redo sheets={printed} face="back" onRedo={(chosen) => send({ type: 'redo', sheets: chosen })} />
      </>}

      {state.phase === 'done' && <Finished job={job} />}
      {state.phase !== 'printing-fronts' && state.phase !== 'printing-backs' && (
        <button className="quiet" onClick={() => { useApp.setState({ job: null }); go('home') }}>{state.phase === 'done' ? 'Back to start' : 'Stop here and continue later'}</button>
      )}
    </section>
  )
}

function Redo({ sheets, face, onRedo }: { sheets: number[]; face: 'front' | 'back'; onRedo: (sheets: number[]) => void }) {
  const [chosen, setChosen] = useState<number[]>([])
  return (
    <details>
      <summary>A sheet went wrong</summary>
      <p>{face === 'front' ? 'Choose the bad sheets, counted from the first one printed. Only their fronts print again.' : 'Choose the bad sheets, counted from the first front printed. Both sides print again on new paper.'}</p>
      <div className="row wrap">
        {sheets.map((sheet, i) => (
          <button key={sheet} aria-pressed={chosen.includes(sheet)} aria-label={`Sheet ${i + 1}`}
            onClick={() => setChosen(chosen.includes(sheet) ? chosen.filter((s) => s !== sheet) : [...chosen, sheet].sort((a, b) => a - b))}>{i + 1}</button>
        ))}
      </div>
      <button disabled={!chosen.length} onClick={() => onRedo(chosen)}>Print {chosen.length ? sheetsText(chosen.length) : 'chosen sheets'} again</button>
    </details>
  )
}

function Finished({ job }: { job: JobView }) {
  const { settings, rounds, sheetCount } = job
  const groups = settings.binding === 'booklet' ? (impose(sheetCount * 4, settings).at(-1)?.group ?? 0) + 1 : 0
  const first = settings.direction === 'ltr' ? 'left' : 'right'
  return <>
    <h1>{sheetCount === 1 ? 'Your sheet is' : `All ${sheetsText(sheetCount)} are`} {job.printer === 'betterprinter-files' ? 'saved' : 'printed'}</h1>
    <h2>Now bind the book</h2>
    {settings.binding === 'booklet' ? (
      <ol className="plain">
        {groups > 1 ? <>
          <li>Split the stack into its {groups} groups, in the order they were printed.</li>
          <li>Fold each group in half down the middle, with the lowest page number on the outside.</li>
          <li>Stack the folded groups in order and sew or glue them along the fold.</li>
        </> : <>
          <li>Keep the stack in order and fold it in half, with page {formatPages([0])} on the outside.</li>
          <li>Staple or sew along the fold.</li>
        </>}
      </ol>
    ) : (
      <ol className="plain">
        <li>{rounds.length > 1 && 'Put the rounds together in order. '}Turn the whole stack so page 1 is on top, then cut it down the middle.</li>
        <li>Put the {first} pile on top of the other pile. Page 1 is on top.</li>
        <li>Glue, punch or spiral-bind the {first} edge.</li>
      </ol>
    )}
    {job.printer === 'betterprinter-files' && <button onClick={() => void window.api.showFiles()}>Show the PDF files</button>}
  </>
}
