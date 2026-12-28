import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { batches, impose, printOrder, printedStack, type Sheet, type Side } from '../../core/imposition'
import { sheetsToPrint, type JobEvent, type JobState, type Phase } from '../../core/job'
import { SPREAD } from '../../core/layout'
import { pageLabel } from '../../core/pageList'
import type { JobView, Printer } from '../../shared/api'
import type { BookSettings } from '../../shared/types'
import { PrinterDrawing } from '../Drawings'
import { FlipGuide } from '../FlipGuide'
import { Picture } from '../Picture'
import { PrinterTest } from '../PrinterTest'
import { useBookPages } from '../bookPages'
import { attempt, useApp } from '../store'

const sheetsText = (n: number): string => `${n} ${n === 1 ? 'sheet' : 'sheets'}`
const blankSheets = (n: number): string => `${n} blank ${n === 1 ? 'sheet' : 'sheets'}`
const ROUND_SIZES = [1, 5, 10, 15, 20, 30, 50]
/** Step of the round that each phase belongs to. */
const STEP: Record<Phase, number> = { ready: 0, 'printing-fronts': 1, 'check-fronts': 1, flip: 2, 'printing-backs': 3, 'check-backs': 3, done: 4 }
type NamePage = (page: number) => string

export function Print() {
  const { job: id, jobs } = useApp()
  const job = jobs.find((j) => j.id === id)
  const [printers, setPrinters] = useState<Printer[] | null>(null)
  const [testing, setTesting] = useState<Printer | null>(null)
  const [name, setName] = useState('')
  const [perRound, setPerRound] = useState<number | null>(null)

  const load = useCallback(() => attempt(async () => {
    const found = await window.api.printers()
    setPrinters(found)
    setName((current) => (found.some((p) => p.name === current) ? current : (found.find((p) => p.isDefault) ?? found.find((p) => !p.virtual) ?? found[0])?.name ?? ''))
  }), [])
  useEffect(load, [load])

  if (testing) return <PrinterTest printer={testing} onCancel={() => setTesting(null)} onDone={() => { setTesting(null); load() }} />
  return job
    ? <Running job={job} printers={printers} onTest={setTesting} />
    : <Setup printers={printers} onTest={setTesting} name={name} setName={setName} perRound={perRound} setPerRound={setPerRound} />
}

function Setup({ printers, onTest, name, setName, perRound: chosen, setPerRound }: {
  printers: Printer[] | null; onTest: (printer: Printer) => void; name: string; setName: (name: string) => void; perRound: number | null; setPerRound: (n: number) => void
}) {
  const { book, edits, settings, set } = useApp()
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false)
  const perRound = chosen ?? (settings.binding === 'booklet' ? 5 : 10)

  const pages = useBookPages(book, edits, settings)
  const sheets = useMemo(() => impose(pages.length, settings), [pages, settings])
  const rounds = useMemo(() => batches(sheets, settings.binding, perRound), [sheets, settings.binding, perRound])
  /** Round sizes that make a difference for this book, by the number of rounds. */
  const choices = useMemo(() => {
    const found = new Map<number, { size: number; perRound: number }>()
    for (const n of [perRound, ...ROUND_SIZES, sheets.length]) {
      const split = batches(sheets, settings.binding, n)
      if (!found.has(split.length)) found.set(split.length, { size: Math.max(0, ...split.map((r) => r.length)), perRound: n })
    }
    return [...found].sort(([a], [b]) => b - a)
  }, [sheets, settings.binding, perRound])
  const printer = printers?.find((p) => p.name === name)
  if (!book) return null
  if (!sheets.length) return <main className="print"><section className="stage-main"><div className="stage-text"><h1>There are no pages to print</h1></div></section></main>

  const ink = settings.blackAndWhite ? 'black ink only' : 'colour'
  const size = Math.max(...rounds.map((r) => r.length))
  return (
    <main className="print">
      <Plan sheets={sheets} rounds={rounds} settings={settings} name={(n) => pageLabel(pages[n])} />
      <section className="stage-main">
        <Ready count={rounds[0].length} printers={printers} printer={printer} busy={busy} onTest={onTest} onPrint={() => attempt(async () => {
          setBusy(true)
          try {
            const job = await window.api.createJob({ bookId: book.id, edits, settings, printer: name, sheetsPerRound: perRound })
            useApp.setState((s) => ({ jobs: [job, ...s.jobs.filter((j) => j.id !== job.id)], job: job.id }))
            await window.api.sendJob(job.id, { type: 'start' })
          } finally {
            setBusy(false)
          }
        })} />
        {changing ? (
          <div className="stage-line settings">
            <label className="field">Printer
              <select value={name} disabled={!printers} onChange={(e) => setName(e.target.value)}>
                {!printers && <option value="">Looking for printers…</option>}
                {printers?.map((p) => <option key={p.name} value={p.name}>{p.label}</option>)}
              </select>
            </label>
            <label className="field">Ink
              <select value={settings.blackAndWhite ? 'black' : 'colour'} onChange={(e) => set({ blackAndWhite: e.target.value === 'black' })}>
                <option value="black">Black only</option>
                <option value="colour">Colour</option>
              </select>
            </label>
            <label className="field">Sheets in each round
              <select value={rounds.length} onChange={(e) => setPerRound(choices.find(([n]) => n === Number(e.target.value))![1].perRound)}>
                {choices.map(([n, { size }]) => <option key={n} value={n}>{n === 1 ? `${sheetsText(size)}, turn over once` : `${sheetsText(size)}, turn over ${n} times`}</option>)}
              </select>
            </label>
            <small>{choices.length > 1 && 'Small rounds waste less paper if something goes wrong.'}</small>
            <div className="row">
              {printer?.profile.tested && !printer.virtual && <button className="quiet" onClick={() => onTest(printer)}>Test printer again</button>}
              <button onClick={() => setChanging(false)}>Done</button>
            </div>
          </div>
        ) : (
          <div className="stage-line">
            <span>{printer ? `${printer.label}, ${ink}, ${rounds.length === 1 ? 'all in one round' : `${sheetsText(size)} in each round`}` : 'Looking for printers…'}</span>
            <button className="quiet" onClick={() => setChanging(true)}>Change</button>
          </div>
        )}
      </section>
    </main>
  )
}

/** Asks for paper, or for a printer test when the printer still needs one. */
function Ready({ count, printers, printer, busy, onPrint, onTest }: {
  count: number; printers: Printer[] | null; printer?: Printer; busy?: boolean; onPrint: () => void; onTest: (printer: Printer) => void
}) {
  if (printer && !printer.virtual && !printer.profile.tested) {
    return <>
      <div className="stage-art"><PrinterDrawing paper="in" /></div>
      <div className="stage-text">
        <h1>Test this printer first</h1>
        <p className="lead">{printer.profile.edgeMarked
          ? 'It takes 2 sheets of plain A4 and 2 questions. After that, the back of each sheet lines up with its front.'
          : 'The test is new. Its sheets now show which edge goes in first, so your old answers no longer fit. It takes 2 sheets of plain A4 and 2 questions.'}</p>
        <button className="primary large" onClick={() => onTest(printer)}>Test printer</button>
      </div>
    </>
  }
  return <>
    <div className="stage-art"><PrinterDrawing paper="in" /></div>
    <div className="stage-text">
      <h1>Put {blankSheets(count)} in the printer</h1>
      <p className="lead">{printer?.virtual ? 'This is a trial run. It saves PDF files and uses no paper.' : 'Plain A4. Take out any other paper first.'}</p>
      <button className="primary large" disabled={!printers || busy} onClick={onPrint}>Print the fronts</button>
    </div>
  </>
}

/** The whole job as a list of rounds, with the steps of the current one. */
function Plan({ sheets, rounds, settings, name, state, turnOver = true, children }: {
  sheets: Sheet[]; rounds: Sheet[][]; settings: BookSettings; name: NamePage; state?: JobState; turnOver?: boolean; children?: ReactNode
}) {
  const booklet = settings.binding === 'booklet'
  const phase = state?.phase ?? 'ready'
  const current = phase === 'done' ? rounds.length : state?.round ?? 0
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { void list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }) }, [current, phase])

  const note = (round: Sheet[]): string => {
    if (!booklet) return sheetsText(round.length)
    const pages = round.flatMap(({ front, back }) => [front.left, front.right, back.left, back.right]).filter((n) => n !== null)
    return pages.length === 1 ? `page ${name(pages[0])}` : `pages ${name(Math.min(...pages))} to ${name(Math.max(...pages))}`
  }
  const steps = (round: Sheet[]): string[] => [
    `Put in ${blankSheets(state?.redo?.length ?? round.length)}`, 'Print the fronts', turnOver ? 'Turn the stack over' : 'Put the stack back in', 'Print the backs'
  ]
  const groups = (sheets.at(-1)?.group ?? 0) + 1
  return (
    <aside className="plan" aria-label="Print job">
      <h2>{sheetsText(sheets.length)}{rounds.length > 1 && `, ${rounds.length} rounds`}</h2>
      <div className="rounds" ref={list}>
        {rounds.map((round, i) => (
          <section key={i} className={i < current ? 'over' : undefined}>
            <h3>{i < current && <Tick />}{rounds.length > 1 ? `Round ${i + 1}` : 'Print'}<span>{i === current && state?.redo ? `${sheetsText(state.redo.length)} again` : note(round)}</span></h3>
            {i === current && (
              <ol>{steps(round).map((text, n) => (
                <li key={n} className={n < STEP[phase] ? 'over' : undefined} aria-current={n === STEP[phase] ? 'step' : undefined}>{n < STEP[phase] ? <Tick /> : <i />}{text}</li>
              ))}</ol>
            )}
          </section>
        ))}
        <section><h3 aria-current={phase === 'done' ? 'step' : undefined}>{booklet ? 'Fold and bind' : 'Cut and bind'}{booklet && groups > 1 && <span>{groups} groups</span>}</h3></section>
      </div>
      {children}
    </aside>
  )
}

const Tick = () => <svg className="tick" viewBox="0 0 24 24" role="img" aria-label="Done"><circle cx="12" cy="12" r="12" /><path d="M7 12.5l3.5 3.5L17 8.5" /></svg>

/** What is printed on one side of a sheet, for the start of a sentence. */
function sideText({ left, right }: Side, name: NamePage): string {
  const pages = [left, right].filter((n) => n !== null).map(name)
  return pages.length === 2 ? `pages ${pages[0]} and ${pages[1]}` : `page ${pages[0]} and a blank page`
}

function Running({ job, printers, onTest }: { job: JobView; printers: Printer[] | null; onTest: (printer: Printer) => void }) {
  const { state, settings, profile } = job
  const { phase } = state
  const go = useApp((s) => s.go)
  // Jobs from an older version may know fewer page names than there are pages.
  const all = useMemo(() => impose(Math.max(job.pageNames.length, job.sheetCount * 4 - 3), settings), [job.pageNames.length, job.sheetCount, settings])
  const name: NamePage = (n) => job.pageNames[n] ?? String(n + 1)
  const rounds = job.rounds.map((round) => round.map((n) => all[n]))
  const sheets = sheetsToPrint(state, job.rounds[state.round])
  // People find a bad sheet by counting them as they came out.
  const printed = printOrder(sheets, 'front', profile)
  const send = (event: JobEvent): void => attempt(() => window.api.sendJob(job.id, event))
  const printing = phase === 'printing-fronts' || phase === 'printing-backs'
  const where = [job.rounds.length > 1 && `Round ${state.round + 1} of ${job.rounds.length}`, state.redo && `${sheetsText(state.redo.length)} again`].filter(Boolean).join(', ')

  return (
    <main className="print">
      <Plan sheets={all} rounds={rounds} settings={settings} name={name} state={state} turnOver={profile.turnOver}>
        {!printing && <button className="quiet" onClick={() => { useApp.setState({ job: null }); go('home') }}>{phase === 'done' ? 'Back to start' : 'Stop and continue later'}</button>}
      </Plan>
      <section className={phase === 'flip' ? 'stage-main wide' : 'stage-main'}>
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

        {phase === 'ready' && <Ready count={sheets.length} printers={printers} printer={printers?.find((p) => p.name === job.printer)} onTest={onTest} onPrint={() => send({ type: 'start' })} />}

        {printing && <>
          <div className="stage-art"><PrinterDrawing paper="out" /></div>
          <div className="stage-text">
            <h1>{phase === 'printing-fronts' ? 'Printing the fronts' : 'Printing the backs'}</h1>
            <p className="lead" role="status">{job.status}</p>
            <button onClick={() => void window.api.cancelPrint(job.id)}>Cancel</button>
          </div>
        </>}

        {phase === 'check-fronts' && <>
          <div className="stage-art"><PrinterDrawing paper="out" /></div>
          <div className="stage-text">
            <h1>Did {sheetsText(sheets.length)} come out clean?</h1>
            <p className="lead">Wait until the printer stops. If a sheet jammed, print its front again and put it back in its place in the stack.</p>
            <button className="primary large" onClick={() => send({ type: 'good' })}>Yes, all good</button>
            <Redo sheets={printed} face="front" onRedo={(chosen) => send({ type: 'redo', sheets: chosen })} />
          </div>
        </>}

        {phase === 'flip' && <Flip job={job} stack={printedStack(sheets, profile).map((n) => all[n])} name={name} where={where} onDone={() => send({ type: 'flipped' })} />}

        {phase === 'check-backs' && <>
          <div className="stage-art"><PrinterDrawing paper="out" /></div>
          <div className="stage-text">
            <h1>Are the backs right too?</h1>
            <p className="lead">Wait until the printer stops, then put this stack aside, in order.</p>
            <button className="primary large" onClick={() => send({ type: 'good' })}>{state.round + 1 < rounds.length ? 'Yes, next round' : 'Yes, finish'}</button>
            <Redo sheets={printed} face="back" onRedo={(chosen) => send({ type: 'redo', sheets: chosen })} />
          </div>
        </>}

        {phase === 'done' && <Finished job={job} groups={(all.at(-1)?.group ?? 0) + 1} first={name(0)} />}
        {phase !== 'done' && phase !== 'flip' && <p className="stage-line"><span role="status">{[where, job.printerLabel].filter(Boolean).join(', ')}</span></p>}
      </section>
    </main>
  )
}

function Flip({ job, stack, name, where, onDone }: { job: JobView; stack: Sheet[]; name: NamePage; where: string; onDone: () => void }) {
  const [top] = stack
  const { right } = top.front
  const what = sideText(top.front, name)
  return <>
    <header>
      <p className="muted" role="status">{where ? `${where}. ` : ''}Fronts are done.</p>
      <h1>{job.profile.turnOver ? 'Turn the stack over' : 'Put the stack back in'}</h1>
    </header>
    <FlipGuide profile={job.profile} count={stack.length}
      sheet={<Picture name={`${job.id} ${top.index}`} ratio={SPREAD.width / SPREAD.height} label="" load={(width) => window.api.jobSide(job.id, top.index, 'front', width)} />}
      look={stack.length > 1 ? `With the printed side facing you, ${what} are on top. Keep this order.` : `It has ${what} on it.`}
      // An older printer test did not say which edge to use, so only that person knows.
      edge={!job.profile.edgeMarked ? 'Use the same edge first as in your printer test.' : right === null ? 'The blank end goes in first.' : `The page ${name(right)} end goes in first.`} />
    <div className="flip-actions">
      <button className="primary large" onClick={onDone}>The stack is in, print the backs</button>
      <span className="muted">If the ink feels damp, wait a minute first.</span>
    </div>
    {stack.length > 1 && (
      <details>
        <summary>Other pages are on top</summary>
        <p>The sheets got mixed. Put them in this order, from top to bottom, with the printed side facing you:</p>
        <ol className="order">{stack.map((sheet) => <li key={sheet.index}>{sideText(sheet.front, name).replace(/^p/, 'P')}</li>)}</ol>
      </details>
    )}
  </>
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

function Finished({ job, groups, first }: { job: JobView; groups: number; first: string }) {
  const { settings, rounds, sheetCount } = job
  const side = settings.direction === 'ltr' ? 'left' : 'right'
  const saved = job.printer === 'betterprinter-files'
  return (
    <div className="stage-text finished">
      <h1>{sheetCount === 1 ? 'Your sheet is' : `All ${sheetsText(sheetCount)} are`} {saved ? 'saved' : 'printed'}</h1>
      <p className="lead">Now bind the book.</p>
      {settings.binding === 'booklet' ? (
        <ol className="plain">
          {groups > 1 ? <>
            <li>Split the stack into its {groups} groups, in the order they were printed.</li>
            <li>Fold each group in half down the middle, with the lowest page number on the outside.</li>
            <li>Stack the folded groups in order and sew or glue them along the fold.</li>
          </> : <>
            <li>Keep the stack in order and fold it in half, with page {first} on the outside.</li>
            <li>Staple or sew along the fold.</li>
          </>}
        </ol>
      ) : (
        <ol className="plain">
          <li>{rounds.length > 1 && 'Put the rounds together in order. '}Turn the whole stack so page {first} is on top, then cut it down the middle.</li>
          <li>Put the {side} pile on top of the other pile. Page {first} is on top.</li>
          <li>Glue, punch or spiral-bind the {side} edge.</li>
        </ol>
      )}
      {saved && <button onClick={() => void window.api.showFiles()}>Show the PDF files</button>}
    </div>
  )
}
