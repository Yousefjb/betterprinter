import type { ReactNode } from 'react'
import type { PrinterProfile } from '../shared/types'
import { Paper, PrinterDrawing } from './Drawings'

/**
 * Shows how to put the printed stack back into the printer. Used for real jobs and for the printer test.
 * `sheet` is the top sheet with the end that goes in first at the bottom.
 */
export function FlipGuide({ profile, count, sheet, look, edge }: { profile: PrinterProfile; count: number; sheet: ReactNode; look: string; edge: string }) {
  const single = count === 1
  const sheets = single ? 'the sheet' : `the ${count} sheets`
  const them = single ? 'it' : 'them'
  return (
    <ol className="flip">
      <li>
        <div className="scene"><Paper single={single}>{sheet}</Paper></div>
        <h2>1. Take out {sheets}</h2>
        <p>{look}</p>
      </li>
      <li>
        {profile.turnOver ? <>
          <div className="scene turning">
            <svg viewBox="0 0 150 46" aria-hidden="true"><path d="M8 40C34 4 108 2 138 34M139 16l-1 18-18-2" /></svg>
            <div><Paper single>{sheet}</Paper><Paper single={single} /></div>
          </div>
          <h2>2. Turn {them} over{!single && ' together'}</h2>
          <p>Sideways, like a page in a book. <strong>Empty paper now faces you.</strong></p>
        </> : <>
          <div className="scene"><Paper single={single}>{sheet}</Paper></div>
          <h2>2. Do not turn {them} over</h2>
          <p><strong>The printed side keeps facing you.</strong></p>
        </>}
      </li>
      <li>
        <div className="scene"><PrinterDrawing paper="above" /></div>
        <h2>3. Put {them} back in</h2>
        <p><strong>{edge}</strong> Leave no other paper in the feeder.</p>
      </li>
    </ol>
  )
}
