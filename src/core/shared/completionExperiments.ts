export const completionExperimentParameter = 'completion-experiment'

export type CompletionProposal = {
  questionId: string
  prompt: string
  reached: number
  dropped: number
  timing: { exits: number; meanSeconds: number } | null
  straightLiningFlags: number
  baselineRevisionId: string
  baselineNumber: number
  variants: Array<{ id: string; number: number }>
}

export type CompletionExperimentInput = {
  baselineRevisionId: string
  variantRevisionId: string
  questionId: string
  startsPerVariant: number
  windowMinutes: number
}

export type ExperimentArm = {
  revisionId: string
  revisionNumber: number
  starts: number
  result: { completions: number; rate: number; interval: { lower: number; upper: number } } | null
}

export type CompletionExperiment = {
  id: string
  path: string
  prompt: string
  startsPerVariant: number
  windowMinutes: number
  stopsAt: string | null
  state: 'enrolling' | 'observing' | 'ready' | 'decided'
  resultsUnavailable: boolean
  publicOpen: boolean
  baseline: ExperimentArm
  variant: ExperimentArm
  winnerRevisionId: string | null
}
