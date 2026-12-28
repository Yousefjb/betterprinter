import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { NO_WEB_EDITS, PLAIN, isPlain, type BlockFormat } from '../../core/format'
import { formatPages, pageLabel, parsePages } from '../../core/pageList'
import { pageKey } from '../../core/pageKey'
import type { Rect } from '../../engine/geometry'
import type { BookEdits, BookInfo, BookPage, Method, PageInk, PageItem, PictureMode, WebBlock } from '../../shared/types'
import { useBookPages } from '../bookPages'
import { FormatPanel } from '../FormatPanel'
import { Picture } from '../Picture'
import { useApp } from '../store'

type Tool = 'select' | 'erase' | 'crop'
const size = (r: Rect): number => (r.right - r.left) * (r.top - r.bottom)
const KIND: Record<string, string> = { text: 'Text', image: 'Picture', path: 'Shape', shading: 'Shape' }

function put<T>(all: Record<number, T>, page: number, value: T | undefined): Record<number, T> {
  const next = { ...all }
  if (value === undefined) delete next[page]
  else next[page] = value
  return next
}

const keyOf = (item: PageItem): string => item.block ?? item.ids[0]
const isPicture = (block: WebBlock): boolean => /^(img|svg|video|canvas)$/.test(block.tag) || (!block.text && block.tag !== 'hr')
const PLURAL: Record<string, string> = { p: 'paragraphs', li: 'list items', pre: 'code blocks', table: 'tables', blockquote: 'quotes', td: 'table cells', figcaption: 'captions' }
const similarName = (tag: string): string => PLURAL[tag] ?? (/^h[1-6]$/.test(tag) ? 'headings of this level' : 'blocks like this')

export function Edit({ book }: { book: BookInfo }) {
  const { edits, settings, page, part, past, future, pending, notice, edit, editWeb, undo, redo, set, show, go } = useApp()
  const [tool, setTool] = useState<Tool>('select')
  const [items, setItems] = useState<PageItem[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [original, setOriginal] = useState(false)
  const [method, setMethod] = useState<Method>('original')
  const [draft, setDraft] = useState<Rect | null>(null)

  const web = book.web ? pending ?? edits.web ?? NO_WEB_EDITS : null
  const pages = useBookPages(book, edits, settings)
  const position = edits.order.indexOf(page)
  const spot = pages.findIndex((p) => p.source === page && p.part === part)
  const dimensions = book.sizes[page] ?? book.sizes[0]
  // Erasing and cropping are done on the page before anything moved, or the areas would not match.
  const shown = useMemo<BookEdits>(() => (tool === 'select' ? { ...edits, crop: {} } : { ...edits, crop: {}, closeGaps: false, formats: {} }), [edits, tool])
  const look = pageKey(page, shown, settings)

  useEffect(() => { setDraft(null) }, [page, tool])
  useEffect(() => { setSelected([]) }, [tool, book.web ? book.web.source : page])
  useEffect(() => {
    let stale = false
    window.api.items(book.id, page, shown, settings).then((found) => { if (!stale) setItems(found) }, (e) => { if (!stale) useApp.getState().fail(e) })
    return () => { stale = true }
  }, [book.id, page, look])

  // Undo or a filter can take the current page away.
  useEffect(() => { if (position < 0 && edits.order.length) show(edits.order[0]) }, [position, edits.order, show])
  useEffect(() => { if (part && spot < 0) show(page, 0) }, [part, spot, page, show])

  const blocks = book.web?.blocks ?? []
  const area = dimensions.width * dimensions.height
  // Largest first, so small items sit on top and stay clickable. Page backgrounds are left out.
  const textOf = (item: PageItem): string => blocks.find((b) => b.id === item.block)?.text ?? item.text
  const clickable = items.filter((i) => !i.removed && i.part === part && size(i.rect) < area * (i.kind === 'path' || i.kind === 'shading' ? 0.5 : 0.85) && size(i.rect) > 4).sort((a, b) => size(b.rect) - size(a.rect))
  const chosen = items.filter((i) => !i.removed && selected.includes(keyOf(i)))
  const count = selected.length
  const picturesOnly = count > 0 && (web ? selected.every((id) => blocks.some((b) => b.id === id && isPicture(b))) : chosen.every((i) => i.kind !== 'text'))
  const looks = web ? web.formats : edits.formats[page] ?? {}
  const format = looks[selected[0]] ?? PLAIN

  const choose = (item: PageItem, add: boolean): void => {
    const key = keyOf(item)
    if (!add) setSelected([key])
    else setSelected(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key])
  }
  const reformat = (change: Partial<BlockFormat>): void => {
    const next: Record<string, BlockFormat> = { ...looks }
    for (const key of selected) {
      const value = { ...PLAIN, ...next[key], ...change }
      if (isPlain(value)) delete next[key]
      else next[key] = value
    }
    if (web) editWeb(() => ({ formats: next }))
    else edit((e) => ({ formats: put(e.formats, page, Object.keys(next).length ? next : undefined) }))
  }
  const remove = (): void => {
    if (web) editWeb((w) => ({ removed: [...new Set([...w.removed, ...selected])] }))
    else edit((e) => ({ removed: put(e.removed, page, [...new Set([...(e.removed[page] ?? []), ...chosen.flatMap((i) => i.ids)])]) }))
    setSelected([])
  }
  const restore = (item: PageItem): void => edit((e) => ({
    removed: put(e.removed, page, (e.removed[page] ?? []).filter((id) => !item.ids.includes(id))),
    pictures: put(e.pictures, page, item.kind === 'image' && e.removeAllPictures
      ? { ...e.pictures[page], [item.ids[0]]: 'auto' as const }
      : Object.fromEntries(Object.entries(e.pictures[page] ?? {}).filter(([id, mode]) => !(item.ids.includes(id) && mode === 'remove'))))
  }))
  const gone = web
    ? web.removed.map((id) => ({ key: id, text: blocks.find((b) => b.id === id)?.text || 'Picture', back: () => editWeb((w) => ({ removed: w.removed.filter((r) => r !== id) })) }))
    : items.filter((i) => i.removed).map((i) => ({ key: i.ids[0], text: i.text || KIND[i.kind], back: () => restore(i) }))
  const pictureIds = blocks.filter(isPicture).map((b) => b.id)
  const withoutPictures = web ? pictureIds.length > 0 && pictureIds.every((id) => web.removed.includes(id)) : edits.removeAllPictures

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
      const field = event.target
      if (field instanceof HTMLSelectElement || (field instanceof HTMLInputElement && field.type !== 'checkbox')) return
      const command = event.metaKey || event.ctrlKey
      const forward = settings.direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
      const step = event.key === forward || event.key === 'PageDown' ? 1 : /^Arrow(Left|Right)$|^PageUp$/.test(event.key) ? -1 : 0
      const next = pages[spot + step]
      if (command && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo() }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && count) remove()
      else if (event.key === 'Escape') { setSelected([]); setDraft(null) }
      else if (step && next) show(next.source, next.part)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const finish = (rect: Rect): void => {
    if (tool === 'erase') edit((e) => ({ erased: put(e.erased, page, [...(e.erased[page] ?? []), rect]) }))
    else setDraft(rect)
  }
  const crop = draft ?? edits.crop[page]
  const single = count === 1 ? chosen[0] : undefined
  const tag = web && count === 1 ? blocks.find((b) => b.id === selected[0])?.tag : undefined

  return (
    <main className="split edit">
      <Pages book={book} pages={pages} move={move} />
      <section className="stage" aria-label={`Page ${page + 1}`}>
        <div className="toolbar">
          <div className="row" role="group" aria-label="Tool">
            {([['select', 'Edit items'], ['erase', 'Erase an area'], ['crop', 'Crop']] as [Tool, string][]).map(([name, label]) => (
              <button key={name} aria-pressed={tool === name} onClick={() => setTool(name)}>{label}</button>
            ))}
          </div>
          <span className="muted" role="status">{pending ? 'Updating pages…' : ''}</span>
          <div className="row">
            <button onClick={undo} disabled={!past.length || pending !== null}>Undo</button>
            <button onClick={redo} disabled={!future.length || pending !== null}>Redo</button>
          </div>
          <label className="switch"><input type="checkbox" checked={original} onChange={(e) => setOriginal(e.target.checked)} />{web ? 'Show in colour' : 'Show original'}</label>
        </div>
        {notice && <div className="notice" role="status"><span>{notice}</span><button className="quiet" onClick={() => useApp.setState({ notice: '' })}>OK</button></div>}
        <div className={pending ? 'canvas-area busy' : 'canvas-area'}>
          <div className="page" style={{ aspectRatio: dimensions.width / dimensions.height, '--ratio': dimensions.width / dimensions.height } as React.CSSProperties}>
            <Picture name={original ? `${book.id} original ${page}` : `${book.id} ${look} ${part}`} ratio={dimensions.width / dimensions.height} label={`Page ${page + 1}`}
              load={async (width) => {
                const view = await window.api.page(book.id, page, width, original ? null : shown, settings, part)
                setMethod(view.method)
                return view.image
              }} />
            {!original && (
              <Overlay dimensions={dimensions} drawing={tool !== 'select'} onDraw={finish}>
                {tool === 'select' && clickable.map((item) => (
                  <Box key={`${keyOf(item)} ${item.ids[0]}`} rect={item.rect} height={dimensions.height} label={`Select ${KIND[item.kind].toLowerCase()}${textOf(item) ? `: ${textOf(item)}` : ''}`}
                    className={selected.includes(keyOf(item)) ? 'item chosen' : 'item'} onClick={(add) => choose(item, add)} />
                ))}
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
        {tool === 'select' && (count > 0 ? (
          <fieldset>
            <legend>{count > 1 ? `${count} items selected` : `${single ? KIND[single.kind] : 'Item'} selected`}</legend>
            {single && textOf(single) && <p className="muted quote" dir="auto">{textOf(single)}</p>}
            <FormatPanel format={format} web={web !== null} picture={picturesOnly} onChange={reformat} />
            {tag && blocks.filter((b) => b.tag === tag).length > 1 && (
              <button onClick={() => setSelected(blocks.filter((b) => b.tag === tag && !web?.removed.includes(b.id)).map((b) => b.id))}>Select all {similarName(tag)}</button>
            )}
            {!web && single?.kind === 'text' && <button onClick={() => setSelected(items.filter((i) => i.kind === 'text' && !i.removed).map(keyOf))}>Select all text on this page</button>}
            {single?.kind === 'image' && settings.blackAndWhite && settings.inkSaver && (
              <label className="field">When printing in black and white
                <select value={edits.pictures[page]?.[single.ids[0]] ?? 'auto'} onChange={(e) => setPicture(single, e.target.value as PictureMode)}>
                  <option value="auto">Clear it if it is a dark screenshot</option>
                  <option value="keep">Leave as it is</option>
                  <option value="invert">Swap dark and light</option>
                </select>
              </label>
            )}
            <button className="primary" onClick={remove}>Remove</button>
          </fieldset>
        ) : <p className="muted">Click a paragraph, picture or shape to change its look or remove it. Hold Shift to select several.</p>)}
        {tool === 'select' && gone.length > 0 && (
          <fieldset>
            <legend>Removed{web ? '' : ' from this page'}</legend>
            <ul className="removed">
              {gone.map((g) => <li key={g.key}><span dir="auto">{g.text}</span><button className="quiet" aria-label={`Restore ${g.text}`} onClick={g.back}>Restore</button></li>)}
            </ul>
          </fieldset>
        )}
        {tool === 'erase' && <p className="muted">Drag over the area to erase. Click an erased area to bring it back.{moves(edits, page) && ' The page is shown before items moved.'}</p>}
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
          <legend>Whole book</legend>
          {web && (
            <label className="field">Text size: {Math.round(web.textSize * 100)}%
              <input type="range" min={0.5} max={1.8} step={0.05} value={web.textSize} onChange={(e) => editWeb(() => ({ textSize: Number(e.target.value) }))} />
            </label>
          )}
          <label className="switch"><input type="checkbox" checked={withoutPictures} disabled={web !== null && !pictureIds.length} onChange={(e) => {
            if (web) editWeb((w) => ({ removed: e.target.checked ? [...new Set([...w.removed, ...pictureIds])] : w.removed.filter((id) => !pictureIds.includes(id)) }))
            else edit(() => ({ removeAllPictures: e.target.checked }))
          }} />Remove all pictures</label>
          {!web && <label className="switch"><input type="checkbox" checked={edits.closeGaps} onChange={(e) => edit(() => ({ closeGaps: e.target.checked }))} />Close the gap when I remove something</label>}
          <label className="switch"><input type="checkbox" checked={settings.blackAndWhite} onChange={(e) => set({ blackAndWhite: e.target.checked })} />Black and white</label>
          {settings.blackAndWhite && (
            <label className="switch"><input type="checkbox" checked={settings.inkSaver} onChange={(e) => set({ inkSaver: e.target.checked })} />Turn dark areas white</label>
          )}
        </fieldset>
        <fieldset>
          <legend>This page</legend>
          {settings.blackAndWhite && settings.inkSaver && (
            <label className="field">Dark areas
              <select value={edits.pageInk[page] ?? 'auto'} onChange={(e) => edit((s) => ({ pageInk: put(s.pageInk, page, e.target.value as PageInk) }))}>
                <option value="auto">Find and clear them</option><option value="off">Leave the page as it is</option><option value="invert">Swap dark and light</option>
              </select>
            </label>
          )}
          {method === 'picture' && !original && <p className="muted">This page is complex, so it prints as a high-quality picture.</p>}
          <div className="row">
            <button onClick={() => move(position, position - 1)} disabled={position <= 0}>Move earlier</button>
            <button onClick={() => move(position, position + 1)} disabled={position >= edits.order.length - 1}>Move later</button>
          </div>
          <button onClick={deletePage} disabled={edits.order.length < 2}>Delete page</button>
        </fieldset>
        <button className="primary" disabled={pending !== null} onClick={() => go('layout')}>Continue to layout</button>
      </aside>
    </main>
  )
}

const moves = (edits: BookEdits, page: number): boolean =>
  Boolean(edits.formats[page]) || (edits.closeGaps && (Boolean(edits.removed[page]?.length) || edits.removeAllPictures))

function Pages({ book, pages, move }: { book: BookInfo; pages: BookPage[]; move: (from: number, to: number) => void }) {
  const { edits, settings, page, part, edit, show } = useApp()
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const dragged = useRef(-1)
  useEffect(() => { setText(formatPages(edits.order)); setBad(false) }, [edits.order])
  useEffect(() => { document.querySelector('.thumb[aria-current]')?.scrollIntoView({ block: 'nearest' }) }, [page, part])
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
        {pages.filter((p) => book.sizes[p.source]).map(({ source: p, part: n }) => (
          <li key={`${p} ${n}`}>
            <button className="thumb" aria-current={p === page && n === part ? 'page' : undefined} aria-label={`Page ${pageLabel({ source: p, part: n })}`} onClick={() => show(p, n)} draggable
              onDragStart={() => { dragged.current = edits.order.indexOf(p) }} onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); move(dragged.current, edits.order.indexOf(p)); dragged.current = -1 }}>
              <Picture name={`${book.id} ${pageKey(p, edits, settings)} ${n}`} ratio={book.sizes[p].width / book.sizes[p].height} label=""
                load={async (width) => (await window.api.page(book.id, p, width, edits, settings, n)).image} />
              <span>{pageLabel({ source: p, part: n })}</span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  )
}

function Box({ rect, height, className, label, onClick }: { rect: Rect; height: number; className: string; label: string; onClick: (add: boolean) => void }) {
  return (
    <rect x={rect.left} y={height - rect.top} width={rect.right - rect.left} height={rect.top - rect.bottom} className={className}
      role="button" tabIndex={0} aria-label={label} onClick={(e) => onClick(e.shiftKey || e.metaKey || e.ctrlKey)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(e.shiftKey) } }} />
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
