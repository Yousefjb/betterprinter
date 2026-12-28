import { useEffect, useRef, useState } from 'react'
import { attempt, useApp } from '../store'

export function Web() {
  const { web, use, error } = useApp()
  const frame = useRef<HTMLDivElement>(null)
  const [address, setAddress] = useState(web.url)
  const [mode, setMode] = useState<'article' | 'page'>('article')
  const [size, setSize] = useState(1)
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (web.url) setAddress(web.url) }, [web.url])

  // The page is a separate native view laid over this empty box, so it must follow the box.
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const place = (): void => {
      const { x, y, width, height } = element.getBoundingClientRect()
      void window.api.webShow({ x, y, width, height })
    }
    const watch = new ResizeObserver(place)
    watch.observe(element)
    addEventListener('resize', place)
    place()
    return () => { watch.disconnect(); removeEventListener('resize', place); void window.api.webHide() }
  }, [error, web.error])

  return (
    <main className="web">
      <form className="address" onSubmit={(e) => { e.preventDefault(); attempt(() => window.api.webGo(address)) }}>
        <button type="button" onClick={() => void window.api.webBack()}>Back</button>
        <input type="text" inputMode="url" aria-label="Web address" value={address} onChange={(e) => setAddress(e.target.value)} />
        <button>Open</button>
        <span className="muted" role="status">{web.loading ? 'Loading…' : ''}</span>
      </form>
      {web.error && <div className="notice bad" role="alert">{web.error}</div>}
      <div className="split">
        <div className="web-frame" ref={frame} />
        <aside className="panel">
          <fieldset>
            <legend>What to print</legend>
            <label className="choice"><input type="radio" name="mode" checked={mode === 'article'} onChange={() => setMode('article')} /><span>Article only<small>Text and pictures, without menus and ads.</small></span></label>
            <label className="choice"><input type="radio" name="mode" checked={mode === 'page'} onChange={() => setMode('page')} /><span>Full page<small>As the site lays it out.</small></span></label>
          </fieldset>
          <fieldset>
            <legend>Hide parts of the page</legend>
            <div className="row">
              <button aria-pressed={web.picking} onClick={() => attempt(() => window.api.webPick(!web.picking))}>{web.picking ? 'Stop hiding' : 'Click to hide'}</button>
              <button className="quiet" onClick={() => attempt(() => window.api.webRestore())}>Undo last</button>
            </div>
            {web.picking && <p className="muted">Click anything on the page to hide it.</p>}
          </fieldset>
          <fieldset>
            <legend>Text size</legend>
            <select aria-label="Text size" value={size} onChange={(e) => setSize(Number(e.target.value))}>
              <option value={0.85}>Small</option><option value={1}>Normal</option><option value={1.2}>Large</option><option value={1.4}>Extra large</option>
            </select>
          </fieldset>
          <button className="primary" disabled={busy || web.loading || !web.url} onClick={() => attempt(async () => {
            setBusy(true)
            try { use(await window.api.webCapture(mode, size)) } finally { setBusy(false) }
          })}>{busy ? 'Making the book…' : 'Make a book'}</button>
        </aside>
      </div>
    </main>
  )
}
