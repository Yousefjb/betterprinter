import { expect, test } from 'vitest'
import { NEW_JOB, next, resume, sheetsToPrint, type JobEvent, type JobState } from '../src/core/job'

const play = (events: JobEvent[], rounds: number, from: JobState = NEW_JOB) => events.reduce((s, e) => next(s, e, rounds), from)
const round: JobEvent[] = [{ type: 'start' }, { type: 'printed' }, { type: 'good' }, { type: 'flipped' }, { type: 'printed' }, { type: 'good' }]

test('two rounds from start to finish', () => {
  expect(play(round, 2)).toMatchObject({ round: 1, phase: 'ready' })
  expect(play([...round, ...round], 2)).toMatchObject({ round: 1, phase: 'done' })
})

test('a bad front is printed again without repeating the round', () => {
  const state = play([{ type: 'start' }, { type: 'printed' }, { type: 'redo', sheets: [3] }], 1)
  expect(state.phase).toBe('printing-fronts')
  expect(sheetsToPrint(state, [0, 1, 2, 3, 4])).toEqual([3])
  const after = next(state, { type: 'printed' }, 1)
  expect(after.phase).toBe('check-fronts')
  expect(sheetsToPrint(after, [0, 1, 2, 3, 4])).toEqual([0, 1, 2, 3, 4])
})

test('a sheet spoiled on its back goes through both sides again, then the job moves on', () => {
  const spoiled = play([...round.slice(0, 5), { type: 'redo', sheets: [2] }], 2)
  expect(spoiled).toMatchObject({ round: 0, phase: 'ready', redo: [2] })
  expect(sheetsToPrint(play([{ type: 'start' }, { type: 'printed' }, { type: 'good' }, { type: 'flipped' }], 2, spoiled), [0, 1, 2])).toEqual([2])
  expect(play(round, 2, spoiled)).toMatchObject({ round: 1, phase: 'ready', redo: null })
})

test('failures go back one step', () => {
  expect(play([{ type: 'start' }, { type: 'failed' }], 1).phase).toBe('ready')
  expect(play([...round.slice(0, 4), { type: 'failed' }], 1).phase).toBe('flip')
})

test('closing the app while printing leads to a check, never a blind reprint', () => {
  expect(resume(play(round.slice(0, 1), 1)).phase).toBe('check-fronts')
  expect(resume(play(round.slice(0, 4), 1)).phase).toBe('check-backs')
  expect(resume(play(round.slice(0, 3), 1)).phase).toBe('flip')
})

test('events that do not fit the current step are ignored', () => {
  expect(play([{ type: 'flipped' }, { type: 'good' }, { type: 'printed' }], 1)).toEqual(NEW_JOB)
})
