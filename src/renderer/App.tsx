import { useEffect } from 'react'
import { Edit } from './screens/Edit'
import { Home } from './screens/Home'
import { Layout } from './screens/Layout'
import { Print } from './screens/Print'
import { Web } from './screens/Web'
import { useApp, type Screen } from './store'

const STEPS: [Screen, string][] = [['edit', 'Edit'], ['layout', 'Layout'], ['print', 'Print']]

export function App() {
  const { screen, book, job, jobs, error, go } = useApp()

  useEffect(() => {
    void window.api.jobs().then((list) => useApp.setState({ jobs: list }))
    const stops = [
      window.api.onJob((view) => useApp.setState((s) => ({ jobs: [view, ...s.jobs.filter((j) => j.id !== view.id)] }))),
      window.api.onProgress((done, total) => useApp.setState({ progress: done < total ? [done, total] : null })),
      window.api.onWeb((web) => useApp.setState({ web })),
      window.api.onWebBook((found) => useApp.getState().use(found))
    ]
    return () => stops.forEach((stop) => stop())
  }, [])

  const title = job ? jobs.find((j) => j.id === job)?.title : book?.title
  return (
    <div className="app">
      <header className="bar">
        <button className="brand" onClick={() => go('home')} aria-current={screen === 'home' ? 'page' : undefined}>BetterPrinter</button>
        <span className="book-title" dir="auto">{screen === 'home' || screen === 'web' ? '' : title}</span>
        {book && !job && (
          <nav className="steps" aria-label="Steps">
            {STEPS.map(([name, label]) => (
              <button key={name} onClick={() => go(name)} aria-current={screen === name ? 'step' : undefined}>{label}</button>
            ))}
          </nav>
        )}
      </header>
      {error && (
        <div className="notice bad" role="alert">
          <span>{error}</span>
          <button className="quiet" onClick={() => useApp.setState({ error: '' })}>Dismiss</button>
        </div>
      )}
      {screen === 'home' && <Home />}
      {screen === 'web' && <Web />}
      {screen === 'edit' && book && <Edit book={book} />}
      {screen === 'layout' && book && <Layout book={book} />}
      {screen === 'print' && <Print />}
    </div>
  )
}
