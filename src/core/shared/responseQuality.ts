import type { FlowStep, ChoiceOption } from '../app/api'
import { matrixAnswerIssue, matrixRows } from './matrix'

export const responseQualityChecks = {
  straightLining: { label: 'Grid straight-lining', reason: 'matrix-straight-lining' },
  fastCompletion: { label: 'Unusually fast completions', reason: 'fast-completion' },
  repeatedText: { label: 'Repeated open-text answers', reason: 'repeated-open-text' },
  gibberish: { label: 'Likely gibberish', reason: 'likely-gibberish' },
} as const

export type ResponseQualitySettings = Partial<Record<keyof typeof responseQualityChecks, boolean>>
type AcceptedAnswer = { stepId: string; value: unknown }

export function responseQualityIssue(value: unknown): string | undefined {
  if (value === undefined) return
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length ||
      Object.entries(value).some(([key, enabled]) => !Object.hasOwn(responseQualityChecks, key) || typeof enabled !== 'boolean')) {
    return 'Choose which response quality checks to enable.'
  }
}

export function openTextAnswers(steps: FlowStep[], answers: AcceptedAnswer[]) {
  const textSteps = new Set(steps.filter(step => step.questionType === 'short_text' || step.questionType === 'long_text').map(step => step.id))
  return answers.flatMap(({ stepId, value }) => typeof value === 'string' && textSteps.has(stepId) ? [{ stepId, text: value }] : [])
}

/** Flag strong signals on standalone Latin-letter strings without a language model or dictionary. */
export function isLikelyGibberish(text: string): boolean {
  const word = text.trim().toLowerCase()
  if (!/^[a-z]{8,}$/.test(word)) return false
  return /^(.)\1{7,}$/.test(word) || /^(.{2,4})\1{5,}$/.test(word) ||
    /[bcdfghjklmnpqrstvwxz]{8}/.test(word) || /asdf|qwer|zxcv|jkl[asdfghjkl]/.test(word)
}

/** Check only complete, valid single-selection grids with at least two rows. */
export function hasStraightLinedMatrix(steps: FlowStep[], choices: ChoiceOption[], answers: AcceptedAnswer[]): boolean {
  return answers.some(answer => {
    const step = steps.find(step => step.id === answer.stepId)
    const settings = step?.questionSettings
    if (step?.questionType !== 'matrix' || !settings || !['single', 'likert5', 'likert7'].includes(String(settings.matrixMode))) return false
    const rows = matrixRows(settings)
    if (rows.length < 2 || matrixAnswerIssue(settings, choices.filter(choice => choice.stepId === step.id).map(choice => choice.id), answer.value, true)) return false
    const values = answer.value as Record<string, string>
    return rows.every(row => values[row.id] === values[rows[0].id])
  })
}
