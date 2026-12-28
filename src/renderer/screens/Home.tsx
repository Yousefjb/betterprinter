import { useState, type DragEvent, type FormEvent } from 'react'
import { impose } from '../../core/imposition'
import type { Phase } from '../../core/job'
import type { JobView } from '../../shared/api'
import { Spread } from '../Drawings'
import { attempt, useApp } from '../store'

const isPassword = (error: unknown): boolean => error instanceof Error && error.name === 'PasswordRequiredError'

const NEXT: Record<Exclude<Phase, 'done'>, string> = {
  ready: 'put in paper', 'printing-fronts': 'check the fronts', 'check-fronts': 'check the fronts',
  flip: 'turn the stack over', 'printing-backs': 'check the backs', 'check-backs': 'check the backs'
}

function jobSummary({ state, rounds, updated, printer }: JobView): string {
  if (state.phase === 'done') {
    const day = new Date(updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
    return `${printer === 'betterprinter-files' ? 'Saved' : 'Printed'} on ${day}`
  }
  return `Next: ${NEXT[state.phase]}${rounds.length > 1 ? `. Round ${state.round + 1} of ${rounds.length}` : ''}`
}

/** The first sheet of the round a job is in. */
function JobSheet({ job }: { job: JobView }) {
  const sheet = impose(job.pageNames.length, job.settings)[job.rounds[job.state.round]?.[0] ?? 0]
  const name = (page: number | null | undefined): string | null => (page === null || page === undefined ? null : job.pageNames[page])
  return <Spread left={name(sheet?.front.left)} right={name(sheet?.front.right)} />
}

export function Home() {
  const { jobs, use, go } = useApp()
  const [locked, setLocked] = useState<{ path: string; retry: boolean } | null>(null)
  const [address, setAddress] = useState('')
  const [over, setOver] = useState(false)
  const [showPrinted, setShowPrinted] = useState(false)
  const [deleting, setDeleting] = useState('')

  const open = (path: string, password?: string): void => attempt(async () => {
    try {
      use(await window.api.openPath(path, password))
    } catch (error) {
      if (!isPassword(error)) throw error
      setLocked({ path, retry: password !== undefined })
    }
  })
  const drop = (event: DragEvent): void => {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files[0]
    if (file) open(window.api.pathOf(file))
  }
  const visit = (event: FormEvent): void => {
    event.preventDefault()
    go('web')
    attempt(() => window.api.webGo(address))
  }

  const done = jobs.filter((j) => j.state.phase === 'done')
  const unfinished = jobs.filter((j) => j.state.phase !== 'done')
  const printed = showPrinted ? done.length > 0 : !unfinished.length
  return (
    <main className="home" onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
      <div className="open-book">
        <section className={over ? 'over' : undefined}>
          <svg viewBox="0 0 54 68" width="54" height="68" aria-hidden="true"><path d="M3 3h32l16 16v46H3zM35 3v16h16M14 33h26M14 42h26M14 51h16" /></svg>
          <h1>Drop a PDF here</h1>
          <p className="lead">Any size works. Each page is fitted to half a sheet.</p>
          <button className="primary large" onClick={() => attempt(async () => {
            const book = await window.api.openDialog().catch((error: Error) => { throw isPassword(error) ? new Error('This PDF needs a password. Drop the file here to type it.') : error })
            if (book) use(book)
          })}>Choose a PDF</button>
        </section>
        <section>
          <svg viewBox="0 0 84 68" width="84" height="68" aria-hidden="true"><path d="M3 8h78v54H3zM3 22h78M12 15h.1M20 15h.1M28 15h.1M14 34h30M14 43h30M14 52h18M56 34h14v18H56z" /></svg>
          <h2>Or use a web page</h2>
          <p className="lead">Articles, recipes, documentation.</p>
          <form onSubmit={visit}>
            <label>Web address<input type="text" inputMode="url" placeholder="example.com/article" value={address} onChange={(e) => setAddress(e.target.value)} required /></label>
            <button className="primary large">Open page</button>
          </form>
        </section>
      </div>

      {locked && (
        <form className="notice" onSubmit={(e) => {
          e.preventDefault()
          const password = new FormData(e.currentTarget).get('password') as string
          setLocked(null)
          open(locked.path, password)
        }}>
          <label>{locked.retry ? 'That password did not work. Try again:' : 'This PDF has a password:'} <input name="password" type="password" autoFocus required /></label>
          <button className="primary">Unlock</button>
          <button type="button" className="quiet" onClick={() => setLocked(null)}>Cancel</button>
        </form>
      )}

      {jobs.length > 0 && (
        <section className="jobs">
          <header>
            <h2>{printed ? 'Printed books' : 'Not finished yet'}</h2>
            {done.length > 0 && done.length < jobs.length && (
              <button className="quiet" onClick={() => setShowPrinted(!showPrinted)}>{printed ? 'Show unfinished jobs' : `Show ${done.length} printed ${done.length === 1 ? 'book' : 'books'}`}</button>
            )}
          </header>
          <ul>
            {(printed ? done : unfinished).map((job) => (
              <li key={job.id}>
                <JobSheet job={job} />
                <div><b dir="auto">{job.title}</b><span className="muted">{jobSummary(job)}</span></div>
                {deleting === job.id ? <>
                  <button className="danger" autoFocus onClick={() => attempt(async () => {
                    await window.api.removeJob(job.id)
                    useApp.setState((s) => ({ jobs: s.jobs.filter((j) => j.id !== job.id), job: s.job === job.id ? null : s.job }))
                  })}>Delete</button>
                  <button className="quiet" onClick={() => setDeleting('')}>Keep</button>
                </> : <>
                  <button onClick={() => { useApp.setState({ job: job.id }); go('print') }}>{job.state.phase === 'done' ? 'How to bind it' : 'Continue'}</button>
                  <button className="icon" title="Delete" aria-label={`Delete print job ${job.title}`} onClick={() => setDeleting(job.id)}>
                    <svg viewBox="0 0 18 20" width="16" height="18" aria-hidden="true"><path d="M1.5 4.5h15M6.5 4.5V2h5v2.5M3.5 4.5l1 13.5h9l1-13.5M7.2 8v6.5M10.8 8v6.5" /></svg>
                  </button>
                </>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
