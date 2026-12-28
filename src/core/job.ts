/** The print, check, flip, print, check cycle. Pure, so every path can be tested without paper. */

export type Phase = 'ready' | 'printing-fronts' | 'check-fronts' | 'flip' | 'printing-backs' | 'check-backs' | 'done'

export interface JobState {
  /** Current round, from 0. */
  round: number
  phase: Phase
  /** Sheets being printed again on both sides, or null for the normal round. */
  redo: number[] | null
  /** Sheets whose front alone is being printed again. */
  fixFronts: number[] | null
}

export type JobEvent =
  | { type: 'start' }
  | { type: 'printed' }
  | { type: 'failed' }
  | { type: 'good' }
  | { type: 'flipped' }
  | { type: 'redo'; sheets: number[] }

export const NEW_JOB: JobState = { round: 0, phase: 'ready', redo: null, fixFronts: null }

export function next(state: JobState, event: JobEvent, rounds: number): JobState {
  const at = (phase: Phase, change: Partial<JobState> = {}): JobState => ({ ...state, ...change, phase })
  switch (`${state.phase}:${event.type}`) {
    case 'ready:start': return at('printing-fronts')
    case 'printing-fronts:printed': return at('check-fronts', { fixFronts: null })
    case 'printing-fronts:failed': return state.fixFronts ? at('check-fronts', { fixFronts: null }) : at('ready')
    case 'check-fronts:good': return at('flip')
    // Fronts are still one-sided here, so only the bad fronts are needed again.
    case 'check-fronts:redo': return event.type === 'redo' ? at('printing-fronts', { fixFronts: event.sheets }) : state
    case 'flip:flipped': return at('printing-backs')
    case 'printing-backs:printed': return at('check-backs')
    case 'printing-backs:failed': return at('flip')
    case 'check-backs:good':
      return state.round + 1 < rounds
        ? { round: state.round + 1, phase: 'ready', redo: null, fixFronts: null }
        : at('done', { redo: null })
    // A sheet spoiled at this point needs new paper, so it goes through the whole cycle by itself.
    case 'check-backs:redo': return event.type === 'redo' ? at('ready', { redo: event.sheets }) : state
    default: return state
  }
}

/** After the app was closed mid-print we cannot know what came out, so ask the person to check. */
export function resume(state: JobState): JobState {
  if (state.phase === 'printing-fronts') return { ...state, phase: 'check-fronts', fixFronts: null }
  if (state.phase === 'printing-backs') return { ...state, phase: 'check-backs' }
  return state
}

/** Sheets to send now, given the sheets of the current round. */
export function sheetsToPrint(state: JobState, round: number[]): number[] {
  return state.fixFronts ?? state.redo ?? round
}
