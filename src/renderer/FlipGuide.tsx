import type { PrinterProfile } from '../shared/types'

/** Shows how to put the printed stack back into the printer. Used for real jobs and for the printer test. */
export function FlipGuide({ profile }: { profile: PrinterProfile }) {
  return (
    <div className="flip">
      <div className="flip-scene" aria-hidden="true">
        <div className={profile.turnOver ? 'flip-paper turns' : 'flip-paper'}>
          <div className="flip-face printed"><i /><i /><i /><i /><b>Printed side</b></div>
          <div className="flip-face blank"><b>Blank side</b></div>
        </div>
        <p>This edge goes in first ↓</p>
      </div>
      <ol>
        <li>Take the printed stack out of the tray. Keep the sheets in order.</li>
        {profile.turnOver
          ? <li>Turn the whole stack over sideways, like a page in a book. The <strong>blank sides now face you</strong>.</li>
          : <li>Do not turn it over. The <strong>printed sides still face you</strong>.</li>}
        <li>Put it back in the paper feeder. The <strong>edge that was nearest to you</strong> in the tray goes in first.</li>
        <li>Make sure no other paper is in the feeder.</li>
      </ol>
      <p className="muted">If the ink feels damp, wait a minute first so it does not smear.</p>
    </div>
  )
}
