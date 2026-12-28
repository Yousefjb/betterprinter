/** What the two test sheets look like after both sides are printed. Fronts have letters, backs have numbers. */
export interface TestAnswers {
  /** Number on top when both sheets are held together with the numbers up. */
  number: 1 | 2
  /** Letter on the other side of that sheet. */
  letter: 'A' | 'B'
  /** Whether the letter is upright after turning the sheet sideways with its number upright. */
  upright: boolean
}

export function learn({ number, letter, upright }: TestAnswers): { flipBacks: boolean; reverseBacks: boolean; reverseStack: boolean } {
  return { flipBacks: upright, reverseStack: number === 1, reverseBacks: (number === 1) !== (letter === 'A') }
}
