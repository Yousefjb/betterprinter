import { useState } from 'react'
import type { Printer } from '../shared/api'
import { UNTESTED_PROFILE, type PrinterProfile } from '../shared/types'
import { FlipGuide } from './FlipGuide'

type Step = 'start' | 'flip' | 'arrow' | 'number' | 'again'

/** Learns how a printer handles a flipped stack, from two test sheets and two questions. */
export function PrinterTest({ printer, onDone, onCancel }: { printer: Printer; onDone: () => void; onCancel: () => void }) {
  const [step, setStep] = useState<Step>('start')
  const [profile, setProfile] = useState<PrinterProfile>({ ...UNTESTED_PROFILE, turnOver: true })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const print = async (face: 'front' | 'back', then: Step): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.api.printTest(printer.name, face)
      setStep(then)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = async (change: Partial<PrinterProfile>): Promise<void> => {
    await window.api.saveProfile(printer.name, { ...profile, ...change, tested: true })
    onDone()
  }

  return (
    <section className="guide" aria-label="Printer test">
      <h1>Test {printer.label}</h1>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {(step === 'start' || step === 'again') && <>
        {step === 'again'
          ? <p>Your printer prints on the side that faces you, so the stack must not be turned over. Test once more with 2 new sheets.</p>
          : <p>Printers feed paper in different ways. This test uses 2 sheets of plain A4 and shows the app how yours works. You only do it once.</p>}
        <div className="row"><button className="primary" disabled={busy} onClick={() => void print('front', 'flip')}>{busy ? 'Printing…' : 'Print 2 test fronts'}</button><button className="quiet" onClick={onCancel}>Cancel</button></div>
      </>}
      {step === 'flip' && <>
        <h2>Put the 2 sheets back</h2>
        <FlipGuide profile={profile} />
        <div className="row"><button className="primary" disabled={busy} onClick={() => void print('back', 'arrow')}>{busy ? 'Printing…' : 'Print 2 test backs'}</button><button className="quiet" onClick={onCancel}>Cancel</button></div>
      </>}
      {step === 'arrow' && <>
        <h2>Hold the sheet marked FRONT 1 with its arrow pointing up. Turn it over sideways, like a page in a book. Where does the arrow on the back point?</h2>
        <div className="answers">
          <button onClick={() => { setProfile({ ...profile, flipBacks: true }); setStep('number') }}><b className="arrow">⇧</b>Up</button>
          <button onClick={() => { setProfile({ ...profile, flipBacks: false }); setStep('number') }}><b className="arrow">⇩</b>Down</button>
          <button onClick={() => { setProfile({ ...profile, turnOver: !profile.turnOver }); setStep('again') }}><b className="arrow">✕</b>The back is empty. Both printed on one side.</button>
        </div>
      </>}
      {step === 'number' && <>
        <h2>What is written on the back of the sheet marked FRONT 1?</h2>
        <div className="answers">
          <button onClick={() => void save({ reverseBacks: false })}><b>BACK 1</b></button>
          <button onClick={() => void save({ reverseBacks: true })}><b>BACK 2</b></button>
        </div>
      </>}
    </section>
  )
}
