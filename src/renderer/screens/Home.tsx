import { useState, type DragEvent, type FormEvent } from 'react'
import type { JobView } from '../../shared/api'
import { attempt, useApp } from '../store'

const isPassword = (error: unknown): boolean => error instanceof Error && error.name === 'PasswordRequiredError'

export function jobSummary({ state, rounds }: JobView): string {
  if (state.phase === 'done') return 'Printed'
  const where = `round ${state.round + 1} of ${rounds.length}`
  return state.phase === 'flip' || state.phase === 'printing-backs' ? `Fronts done, ${where}` : `Stopped at ${where}`
}

export function Home() {
  const { jobs, use, go } = useApp()
  const [locked, setLocked] = useState<{ path: string; retry: boolean } | null>(null)
  const [address, setAddress] = useState('')
  const [over, setOver] = useState(false)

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

  return (
    <main className="home" onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
      <h1>Print a book on both sides, one side at a time</h1>
      <div className="sources">
        <section className={over ? 'source over' : 'source'}>
          <h2>From a PDF</h2>
          <p>Drop a file here, or choose one.</p>
          <button className="primary" onClick={() => attempt(async () => {
            const book = await window.api.openDialog().catch((error: Error) => { throw isPassword(error) ? new Error('This PDF needs a password. Drop the file here to type it.') : error })
            if (book) use(book)
          })}>Choose PDF</button>
        </section>
        <section className="source">
          <h2>From the web</h2>
          <p>Open a page and turn it into a book.</p>
          <form onSubmit={visit}>
            <input type="text" inputMode="url" aria-label="Web address" placeholder="example.com/article" value={address} onChange={(e) => setAddress(e.target.value)} required />
            <button className="primary">Open page</button>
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
          <h2>Print jobs</h2>
          <ul>
            {jobs.map((job) => (
              <li key={job.id}>
                <span className="job-name" dir="auto">{job.title}</span>
                <span className="muted">{job.sheetCount} {job.sheetCount === 1 ? 'sheet' : 'sheets'} · {jobSummary(job)}</span>
                <button onClick={() => { useApp.setState({ job: job.id }); go('print') }}>{job.state.phase === 'done' ? 'View' : 'Continue'}</button>
                <button className="quiet" aria-label={`Delete print job ${job.title}`} onClick={() => attempt(async () => {
                  await window.api.removeJob(job.id)
                  useApp.setState((s) => ({ jobs: s.jobs.filter((j) => j.id !== job.id), job: s.job === job.id ? null : s.job }))
                })}>Delete</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
