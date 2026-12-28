import type { ReactNode } from 'react'

/** Half of a drawn sheet: a page number over grey lines, or empty when the page is blank. */
function Leaf({ name }: { name: string | null }) {
  return <div className="leaf">{name !== null && <><b>{name}</b><i /></>}</div>
}

/** A drawn sheet with two pages next to each other. */
export function Spread({ left, right }: { left: string | null; right: string | null }) {
  return <div className="spread" aria-hidden="true"><Leaf name={left} /><Leaf name={right} /></div>
}

/** One side of a printer test sheet, as it comes out of the printer. */
export function TestSheet({ mark, down, over }: { mark: string; down?: boolean; over?: string }) {
  return (
    <span className={down ? 'test-sheet down' : 'test-sheet'} aria-hidden="true">
      {/[A-Z]/.test(mark) && <i />}
      {over && <s>{over}</s>}
      <b>{mark}</b>
    </span>
  )
}

/** Portrait paper, a stack unless it is `single`. The coloured edge is the one that goes into the printer first. */
export function Paper({ single, children }: { single?: boolean; children?: ReactNode }) {
  return <div className={single ? 'paper single' : 'paper'} aria-hidden="true">{children}</div>
}

/** A printer with paper standing in its feeder, above its feeder with the edge that goes in first, or coming out. */
export function PrinterDrawing({ paper }: { paper: 'in' | 'above' | 'out' }) {
  return (
    <svg className="printer" viewBox="0 0 420 340" aria-hidden="true">
      {paper === 'in' && <g className="sheet"><path d="M138 4h152v150H138z" /><path d="M134 8h152v150H134z" /></g>}
      {paper === 'above' && <>
        <g className="sheet"><path d="M138 2h152v112H138z" /><path d="M134 6h152v112H134z" /></g>
        <path className="edge" d="M134 112h152v7H134z" />
        <path className="arrows" d="M108 62v48M94 97l14 15 14-15M312 62v48M298 97l14 15 14-15" />
      </>}
      <path className="lid" d="M74 142h272l20 34H54z" /><path className="slot" d="M112 148h196l5 12H107z" />
      <rect className="body" x="44" y="172" width="332" height="98" rx="12" /><rect className="lid" x="62" y="188" width="74" height="26" rx="5" /><circle className="light" cx="352" cy="201" r="5" />
      <rect className="slot" x="104" y="230" width="212" height="13" rx="3" /><path className="tray" d="M112 243h196l22 82H90z" />
      {paper === 'out' && <g className="sheet"><path d="M128 236h164l14 84H114z" /></g>}
    </svg>
  )
}
