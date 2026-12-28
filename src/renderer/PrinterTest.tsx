import { useState, type ReactNode } from 'react'
import { learn, type TestAnswers } from '../core/printerTest'
import type { Printer } from '../shared/api'
import { UNTESTED_PROFILE } from '../shared/types'
import { PrinterDrawing, TestSheet } from './Drawings'
import { FlipGuide } from './FlipGuide'

type Step = 'start' | 'flip' | 'number' | 'letter'

/** Learns how a printer handles a flipped stack, from two test sheets and two questions. */
export function PrinterTest({ printer, onDone, onCancel }: { printer: Printer; onDone: () => void; onCancel: () => void }) {
  const [step, setStep] = useState<Step>('start')
  const [turnOver, setTurnOver] = useState(true)
  const [again, setAgain] = useState(false)
  const [number, setNumber] = useState<1 | 2>(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const attempt = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const print = (face: 'front' | 'back', then: Step): void => void attempt(async () => {
    await window.api.printTest(printer.name, face)
    setStep(then)
  })
  const save = (letter: TestAnswers['letter'], upright: boolean): void => void attempt(async () => {
    await window.api.saveProfile(printer.name, { ...UNTESTED_PROFILE, ...learn({ number, letter, upright }), turnOver, tested: true })
    onDone()
  })
  const chooseNumber = (chosen: 1 | 2): void => { setNumber(chosen); setStep('letter') }
  const restart = (): void => { setAgain(false); setStep('start') }
  const answer = (picture: ReactNode, text: string, choose: () => void): ReactNode => <button key={text} disabled={busy} onClick={choose}>{picture}<span>{text}</span></button>

  return (
    <main className="test">
      <header>
        <p className="muted">{printer.label}{step === 'number' ? ', question 1 of 2' : step === 'letter' ? ', question 2 of 2' : ''}</p>
        {step === 'start' && <>
          <h1>{again ? 'Test once more' : 'Test your printer'}</h1>
          <p className="lead">{again
            ? 'Your printer prints on the side that faces you, so the sheets must not be turned over. Put 2 new sheets of A4 in the printer.'
            : 'Printers feed paper in different ways. This shows the app how yours works. Put 2 sheets of plain A4 in the printer.'}</p>
        </>}
        {step === 'flip' && <h1>Put the 2 sheets back in</h1>}
        {step === 'number' && <>
          <h1>Which number is on top?</h1>
          <p className="lead">Pick up both sheets together, without mixing them. Turn them so you see a number.</p>
        </>}
        {step === 'letter' && <>
          <h1>What is on the other side?</h1>
          <p className="lead">Hold the top sheet with its number the right way up. Turn it over sideways, like a page in a book.</p>
        </>}
      </header>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {step === 'start' && <div className="test-start"><PrinterDrawing paper="in" /></div>}
      {step === 'flip' && <FlipGuide profile={{ ...UNTESTED_PROFILE, turnOver }} count={2} sheet={<TestSheet mark="A" down />}
        look="They have a black strip and a letter, A or B. Keep them in the order they came out." edge="The black strip goes in first." />}
      {step === 'number' && <div className="answers stacked">
        {answer(<TestSheet mark="1" />, 'Number 1', () => chooseNumber(1))}
        {answer(<TestSheet mark="2" />, 'Number 2', () => chooseNumber(2))}
        {answer(<TestSheet mark="A" over="1" />, 'A letter and a number on the same side', () => { setTurnOver(!turnOver); setAgain(true); setStep('start') })}
      </div>}
      {step === 'letter' && <div className="answers">
        {(['A', 'B'] as const).flatMap((letter) => [
          answer(<TestSheet mark={letter} />, letter, () => save(letter, true)),
          answer(<TestSheet mark={letter} down />, `${letter}, upside down`, () => save(letter, false))
        ])}
      </div>}
      <footer>
        {step === 'start' && <button className="primary large" disabled={busy} onClick={() => print('front', 'flip')}>{busy ? 'Printing…' : 'Print the first side'}</button>}
        {step === 'flip' && <button className="primary large" disabled={busy} onClick={() => print('back', 'number')}>{busy ? 'Printing…' : 'The sheets are in, print the second side'}</button>}
        {step === 'number' && <button className="quiet" onClick={restart}>Print the sheets again</button>}
        {step === 'letter' && <button className="quiet" onClick={() => setStep('number')}>Back to question 1</button>}
        <button className="quiet" onClick={onCancel}>Stop the test</button>
      </footer>
    </main>
  )
}
