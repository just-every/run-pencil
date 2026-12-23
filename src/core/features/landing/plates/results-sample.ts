import { sample } from '../sample'

/**
 * The sample numbers the results plate draws, for one revision of the sample flow. Only the counts below are chosen;
 * every figure on the plate is derived from them and formatted as ResultsPage.tsx, AnswerEvidence.tsx and
 * StepSessionMetrics.tsx format theirs, so no two numbers can disagree. Every view starts and every start reaches the
 * first question. Only completed responses count as answers, so the first question has as many answers as responses.
 * The page labels these as sample numbers: they are not product data or claims.
 */
const starts = 61
const views = starts
const firstAnswers = [
  { label: sample.great.answer, count: 24 },
  { label: sample.good.answer, count: 14 },
  { label: sample.better.answer, count: 10 },
] as const

const liveCompletions = firstAnswers.reduce((total, answer) => total + answer.count, 0)
const dropped = starts - liveCompletions
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0)

/** "1 answer", "48 answers", as AnswerEvidence.tsx counts answers. */
export const answerCount = (value: number) => `${value} ${value === 1 ? 'answer' : 'answers'}`

export const resultsSample = {
  flowTitle: 'Customer feedback',
  responses: liveCompletions,
  starts,
  views,
  liveCompletions,
  completionRate: `${share(liveCompletions, views)}%`,
  question: {
    prompt: sample.question,
    answered: liveCompletions,
    choices: firstAnswers.map(answer => ({ ...answer, share: share(answer.count, liveCompletions), width: (answer.count / liveCompletions) * 100 })),
    reached: starts,
    dropped,
    dropOff: share(dropped, starts),
  },
} as const
