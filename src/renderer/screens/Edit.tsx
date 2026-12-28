import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { formatPages, parsePages } from '../../core/pageList'
import { pageKey } from '../../core/pageKey'
import type { Rect } from '../../engine/geometry'
import type { BookEdits, BookInfo, Method, PageInk, PageItem, PictureMode } from '../../shared/types'
import { Picture } from '../Picture'
import { attempt, useApp } from '../store'

type Tool = 'select' | 'erase' | 'crop'
const size = (r: Rect): number => (r.right - r.left) * (r.top - r.bottom)
const KIND: Record<string, string> = { text: 'Text', image: 'Picture', path: 'Shape', shading: 'Shape' }

function put<T>(all: Record<number, T>, page: number, value: T | undefined): Record<number, T> {
  const next = { ...all }
  if (value === undefined) delete next[page]
  else next[page] = value
  return next
}

export function Edit({ book }: { book: BookInfo }) {
  const { edits, settings, page, past, future, edit, undo, redo, set, show, go } = useApp()
  const [tool, setTool] = useState<Tool>('select')
  const [items, setItems] = useState<PageItem[]>([])
  const [selected, setSelected] = useState<PageItem | null>(null)
  const [original, setOriginal] = useState(false)
  const [method, setMethod] = useState<Method>('original')
  const [draft, setDraft] = useState<Rect | null>(null)

  const position = edits.order.indexOf(page)
  const dimensions = book.sizes[page]
  // The page stays whole while editing. The cropped-off part is shaded instead.
  const shown = useMemo<BookEdits>(() => ({ ...edits, crop: {} }), [edits])

  useEffect(() => { setSelected(null); setDraft(null) }, [page, tool])
  useEffect(() => {
    let stale = false
    setItems([])
    attempt(async () => {
      const found = await window.api.items(book.id, page)
      if (!stale) setItems(found)
    })
    return () => { stale = true }
  }, [book.id, page])

  // Undo or a filter can take the current page away.
  useEffect(() => { if (position < 0 && edits.order.length) show(edits.order[0]) }, [position, edits.order, show])

  const removed = new Set(edits.removed[page] ?? [])
  const isRemoved = (item: PageItem): boolean => item.ids.every((id) => removed.has(id)) || edits.pictures[page]?.[item.ids[0]] === 'remove'
  const area = dimensions.width * dimensions.height
  // Largest first, so small items sit on top and stay clickable. Page backgrounds are left out.
  const clickable = items.filter((i) => size(i.rect) < area * 0.85 && size(i.rect) > 4).sort((a, b) => size(b.rect) - size(a.rect))

  const remove = (item: PageItem): void => {
    edit((e) => ({ removed: put(e.removed, page, [...new Set([...(e.removed[page] ?? []), ...item.ids])]) }))
    setSelected(null)
  }
  const restore = (item: PageItem): void => edit((e) => ({
    removed: put(e.removed, page, (e.removed[page] ?? []).filter((id) => !item.ids.includes(id))),
    pictures: put(e.pictures, page, Object.fromEntries(Object.entries(e.pictures[page] ?? {}).filter(([id, mode]) => !(item.ids.includes(id) && mode === 'remove'))))
  }))
  const setPicture = (item: PageItem, mode: PictureMode): void =>
    edit((e) => ({ pictures: put(e.pictures, page, { ...e.pictures[page], [item.ids[0]]: mode }) }))
  const move = (from: number, to: number): void => {
    if (from === to || from < 0 || to < 0 || to >= edits.order.length) return
    edit((e) => {
      const order = [...e.order]
      order.splice(to, 0, ...order.splice(from, 1))
      return { order }
    })
  }
  const deletePage = (): void => {
    if (edits.order.length < 2) return
    const neighbour = edits.order[position + 1] ?? edits.order[position - 1]
    edit((e) => ({ order: e.order.filter((p) => p !== page) }))
    show(neighbour)
  }

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
      const command = event.metaKey || event.ctrlKey
      const forward = settings.direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
      const step = event.key === forward || event.key === 'PageDown' ? 1 : /^Arrow(Left|Right)$|^PageUp$/.test(event.key) ? -1 : 0
      if (command && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo() }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && selected) remove(selected)
      else if (event.key === 'Escape') { setSelected(null); setDraft(null) }
      else if (step && edits.order[position + step] !== undefined) show(edits.order[position + step])
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const finish = (rect: Rect): void => {
    if (tool === 'erase') edit((e) => ({ erased: put(e.erased, page, [...(e.erased[page] ?? []), rect]) }))
    else setDraft(rect)
  }
  const crop = draft ?? edits.crop[page]

  return (
    <main className="split edit">
      <Pages book={book} move={move} />
      <section className="stage" aria-label={`Page ${page + 1}`}>
        <div className="toolbar">
          <div className="row" role="group" aria-label="Tool">
            {([['select', 'Remove items'], ['erase', 'Erase an area'], ['crop', 'Crop']] as [Tool, string][]).map(([name, label]) => (
              <button key={name} aria-pressed={tool === name} onClick={() => setTool(name)}>{label}</button>
            ))}
          </div>
          <div className="row">
            <button onClick={undo} disabled={!past.length}>Undo</button>
            <button onClick={redo} disabled={!future.length}>Redo</button>
          </div>
          <label className="switch"><input type="checkbox" checked={original} onChange={(e) => setOriginal(e.target.checked)} />Show original</label>
        </div>
        <div className="canvas-area">
          <div className="page" style={{ aspectRatio: dimensions.width / dimensions.height, '--ratio': dimensions.width / dimensions.height } as React.CSSProperties}>
            <Picture name={original ? `original ${page}` : pageKey(page, shown, settings)} ratio={dimensions.width / dimensions.height} label={`Page ${page + 1}`}
              load={async (width) => {
                const view = await window.api.page(book.id, page, width, original ? null : shown, settings)
                setMethod(view.method)
                return view.image
              }} />
            {!original && (
              <Overlay dimensions={dimensions} drawing={tool !== 'select'} onDraw={finish}>
                {tool === 'select' && clickable.map((item) => {
                  const gone = isRemoved(item) || (item.kind === 'image' && edits.removeAllPictures && !item.wholePage && edits.pictures[page]?.[item.ids[0]] === undefined)
                  return (
                    <Box key={item.ids[0]} rect={item.rect} height={dimensions.height} label={`${gone ? 'Restore' : 'Select'} ${KIND[item.kind].toLowerCase()}`}
                      className={gone ? 'gone' : selected?.ids[0] === item.ids[0] ? 'item chosen' : 'item'}
                      onClick={() => { if (!gone) setSelected(item); else if (isRemoved(item)) restore(item); else setPicture(item, 'auto') }} />
                  )
                })}
                {tool === 'erase' && (edits.erased[page] ?? []).map((rect, n) => (
                  <Box key={n} rect={rect} height={dimensions.height} className="gone" label="Bring back erased area"
                    onClick={() => edit((e) => ({ erased: put(e.erased, page, (e.erased[page] ?? []).filter((_, i) => i !== n)) }))} />
                ))}
                {crop && <path className="shade" fillRule="evenodd" d={`M0 0H${dimensions.width}V${dimensions.height}H0ZM${crop.left} ${dimensions.height - crop.top}H${crop.right}V${dimensions.height - crop.bottom}H${crop.left}Z`} />}
              </Overlay>
            )}
          </div>
        </div>
      </section>

      <aside className="panel">
        {tool === 'select' && (selected ? (
          <fieldset>
            <legend>{KIND[selected.kind]} selected</legend>
            <button className="primary" onClick={() => remove(selected)}>Remove</button>
            {selected.kind === 'image' && settings.blackAndWhite && settings.inkSaver && (
              <label className="field">When printing in black and white
                <select value={edits.pictures[page]?.[selected.ids[0]] ?? 'auto'} onChange={(e) => setPicture(selected, e.target.value as PictureMode)}>
                  <option value="auto">Clear it if it is a dark screenshot</option>
                  <option value="keep">Leave as it is</option>
                  <option value="invert">Swap dark and light</option>
                </select>
              </label>
            )}
          </fieldset>
        ) : <p className="muted">Click a picture, paragraph or shape to remove it. Click a dashed outline to bring it back.</p>)}
        {tool === 'erase' && <p className="muted">Drag over the area to erase. Click an erased area to bring it back.</p>}
        {tool === 'crop' && (
          <fieldset>
            <legend>Crop</legend>
            {!crop && <p className="muted">Drag over the part of the page to keep.</p>}
            {draft && <>
              <button className="primary" onClick={() => { edit((e) => ({ crop: put(e.crop, page, draft) })); setDraft(null) }}>Crop this page</button>
              <button onClick={() => { edit((e) => ({ crop: Object.fromEntries(e.order.map((p) => [p, draft])) })); setDraft(null) }}>Crop all pages</button>
            </>}
            {!draft && edits.crop[page] && <button onClick={() => edit((e) => ({ crop: put(e.crop, page, undefined) }))}>Remove crop from this page</button>}
            {!draft && Object.keys(edits.crop).length > 1 && <button onClick={() => edit(() => ({ crop: {} }))}>Remove crop from all pages</button>}
          </fieldset>
        )}

        <fieldset>
          <legend>This page</legend>
          <div className="row">
            <button onClick={() => move(position, position - 1)} disabled={position <= 0}>Move earlier</button>
            <button onClick={() => move(position, position + 1)} disabled={position >= edits.order.length - 1}>Move later</button>
          </div>
          <button onClick={deletePage} disabled={edits.order.length < 2}>Delete page</button>
        </fieldset>

        <fieldset>
          <legend>Whole book</legend>
          <label className="switch"><input type="checkbox" checked={edits.removeAllPictures} onChange={(e) => edit(() => ({ removeAllPictures: e.target.checked }))} />Remove all pictures</label>
          <label className="switch"><input type="checkbox" checked={settings.blackAndWhite} onChange={(e) => set({ blackAndWhite: e.target.checked })} />Black and white</label>
          {settings.blackAndWhite && (
            <label className="switch"><input type="checkbox" checked={settings.inkSaver} onChange={(e) => set({ inkSaver: e.target.checked })} />Turn dark areas white</label>
          )}
          {settings.blackAndWhite && settings.inkSaver && (
            <label className="field">Dark areas on this page
              <select value={edits.pageInk[page] ?? 'auto'} onChange={(e) => edit((s) => ({ pageInk: put(s.pageInk, page, e.target.value as PageInk) }))}>
                <option value="auto">Find and clear them</option><option value="off">Leave the page as it is</option><option value="invert">Swap dark and light</option>
              </select>
            </label>
          )}
          {method === 'picture' && !original && <p className="muted">This page is complex, so it prints as a high-quality picture.</p>}
        </fieldset>
        <button className="primary" onClick={() => go('layout')}>Continue to layout</button>
      </aside>
    </main>
  )
}

function Pages({ book, move }: { book: BookInfo; move: (from: number, to: number) => void }) {
  const { edits, settings, page, edit, show } = useApp()
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const dragged = useRef(-1)
  useEffect(() => { setText(formatPages(edits.order)); setBad(false) }, [edits.order])
  useEffect(() => { document.querySelector('.thumb[aria-current]')?.scrollIntoView({ block: 'nearest' }) }, [page])
  const missing = book.pageCount - edits.order.length

  return (
    <aside className="pages">
      <form onSubmit={(e) => {
        e.preventDefault()
        const order = parsePages(text, book.pageCount)
        setBad(!order)
        if (order) edit(() => ({ order }))
      }}>
        <label className="field">Pages to print
          <input type="text" value={text} aria-invalid={bad} onChange={(e) => setText(e.target.value)} onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
        </label>
        {bad && <p className="bad-text">Use numbers from 1 to {book.pageCount}, such as 1-20, 35.</p>}
      </form>
      {missing > 0 && <button className="quiet" onClick={() => edit(() => ({ order: Array.from({ length: book.pageCount }, (_, i) => i) }))}>Restore {missing} deleted {missing === 1 ? 'page' : 'pages'}</button>}
      <ol>
        {edits.order.map((p, position) => (
          <li key={p}>
            <button className="thumb" aria-current={p === page ? 'page' : undefined} aria-label={`Page ${p + 1}`} onClick={() => show(p)} draggable
              onDragStart={() => { dragged.current = position }} onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); move(dragged.current, position); dragged.current = -1 }}>
              <Picture name={pageKey(p, edits, settings)} ratio={book.sizes[p].width / book.sizes[p].height} label=""
                load={async (width) => (await window.api.page(book.id, p, width, edits, settings)).image} />
              <span>{p + 1}</span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  )
}

function Box({ rect, height, className, label, onClick }: { rect: Rect; height: number; className: string; label: string; onClick: () => void }) {
  return (
    <rect x={rect.left} y={height - rect.top} width={rect.right - rect.left} height={rect.top - rect.bottom} className={className}
      role="button" tabIndex={0} aria-label={label} onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }} />
  )
}

/** Sits over the page. Its units are the page's own points, measured from the top left. */
function Overlay({ dimensions, drawing, onDraw, children }: {
  dimensions: { width: number; height: number }; drawing: boolean; onDraw: (rect: Rect) => void; children: React.ReactNode
}) {
  const [drag, setDrag] = useState<{ x: number; y: number; x2: number; y2: number } | null>(null)
  const point = (event: PointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const box = event.currentTarget.getBoundingClientRect()
    const within = (value: number, max: number): number => Math.min(max, Math.max(0, value))
    return {
      x: within(((event.clientX - box.left) / box.width) * dimensions.width, dimensions.width),
      y: within(((event.clientY - box.top) / box.height) * dimensions.height, dimensions.height)
    }
  }
  return (
    <svg className={drawing ? 'overlay drawing' : 'overlay'} viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
      onPointerDown={(e) => {
        if (!drawing || e.button !== 0) return
        const { x, y } = point(e)
        setDrag({ x, y, x2: x, y2: y })
      }}
      onPointerMove={(e) => {
        if (!drag) return
        // Taken only once the pointer moves, so a plain click still reaches the erased areas.
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId)
        const { x, y } = point(e)
        setDrag({ ...drag, x2: x, y2: y })
      }}
      onPointerUp={() => {
        if (!drag) return
        setDrag(null)
        const { x, y, x2, y2 } = drag
        if (Math.abs(x - x2) < 4 || Math.abs(y - y2) < 4) return
        onDraw({ left: Math.min(x, x2), right: Math.max(x, x2), top: dimensions.height - Math.min(y, y2), bottom: dimensions.height - Math.max(y, y2) })
      }}>
      {children}
      {drag && <rect className="drag" x={Math.min(drag.x, drag.x2)} y={Math.min(drag.y, drag.y2)} width={Math.abs(drag.x - drag.x2)} height={Math.abs(drag.y - drag.y2)} />}
    </svg>
  )
}
