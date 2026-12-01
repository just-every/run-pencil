import type { FlowStep } from '../app/api'
import { evaluateCondition, type Condition } from './conditions'
import { selectedChoiceIds } from './otherChoices'

type QuizChoice = { choiceId: string; points: number }
type GradedQuestion = { stepId: string; choices: Array<QuizChoice & { correct: boolean }>; correctFeedback: string; incorrectFeedback: string }
type PersonalityQuestion = { stepId: string; choices: Array<QuizChoice & { outcomeId: string | null }>; feedback: string }
type QuizRule = { condition: Condition; completionStepId: string }
export type QuizSettings = { rules: QuizRule[] } & (
  | { mode: 'graded'; passPoints: number; questions: GradedQuestion[] }
  | { mode: 'personality'; outcomes: Array<{ id: string; label: string }>; questions: PersonalityQuestion[] }
)
export type QuizResult = { score: number; completionStepId: string; outcomeId?: string; passed?: boolean; correctness?: Array<{ stepId: string; correct: boolean }> }
export type QuizReceipt = { score: number; passed?: boolean; outcome?: { id: string; label: string }; feedback: Array<{ stepId: string; text: string; correct?: boolean }> }

export const quizChoiceTypes = ['single_choice', 'multiple_choice', 'dropdown']
export const quizLimits = { points: 1000, outcomes: 20, rules: 20, feedback: 1000 }

export function quizOperands(quiz?: QuizSettings): FlowStep[] {
  if (!quiz) return []
  const base = { position: -1, kind: 'question' as const, helperText: null, required: false, nextStepId: null, questionSettings: null }
  return [
    { ...base, id: 'quiz:score', prompt: 'Quiz score', questionType: 'number' },
    ...(quiz.mode === 'personality' ? [{ ...base, id: 'quiz:outcome', prompt: 'Top outcome', questionType: 'single_choice' as const }] : []),
  ]
}

export function quizOutcomeChoices(quiz?: QuizSettings) {
  return quiz?.mode === 'personality' ? quiz.outcomes.map(({ id, label }, position) => ({ id, label, position, stepId: 'quiz:outcome', value: id })) : []
}

/** Receives only accepted answers. Rules select the first matching completion after the ordinary path ends. */
export function scoreQuiz(quiz: QuizSettings, answers: Record<string, unknown>, fallbackCompletionId: string): QuizResult {
  const result: QuizResult = { score: 0, completionStepId: fallbackCompletionId }
  if (quiz.mode === 'graded') {
    result.correctness = []
    for (const question of quiz.questions) {
      const selected = new Set(selectedChoiceIds(answers[question.stepId]))
      if (!selected.size) continue
      const correct = question.choices.filter(choice => choice.correct)
      result.correctness.push({ stepId: question.stepId, correct: selected.size === correct.length && correct.every(choice => selected.has(choice.choiceId)) })
      for (const choice of question.choices) if (selected.has(choice.choiceId)) result.score += choice.points
    }
    result.passed = result.score >= quiz.passPoints
  } else {
    const tallies = new Map<string, number>()
    for (const question of quiz.questions) {
      const selected = new Set(selectedChoiceIds(answers[question.stepId]))
      for (const { choiceId, outcomeId, points } of question.choices) {
        if (outcomeId && selected.has(choiceId)) tallies.set(outcomeId, (tallies.get(outcomeId) ?? 0) + points)
      }
    }
    for (const { id } of quiz.outcomes) {
      const points = tallies.get(id) ?? 0
      if (points > result.score) { result.score = points; result.outcomeId = id }
    }
  }
  const operands = { ...answers, 'quiz:score': result.score, 'quiz:outcome': result.outcomeId }
  result.completionStepId = quiz.rules.find(rule => evaluateCondition(rule.condition, operands).matched)?.completionStepId ?? fallbackCompletionId
  return result
}

export function quizReceipt(quiz: QuizSettings | undefined, result: QuizResult | undefined, answers: Record<string, unknown>): QuizReceipt | undefined {
  if (!quiz || !result) return undefined
  const feedback: QuizReceipt['feedback'] = []
  if (quiz.mode === 'graded') {
    const byStep = new Map(quiz.questions.map(question => [question.stepId, question]))
    for (const { stepId, correct } of result.correctness ?? []) {
      const question = byStep.get(stepId)
      if (question) feedback.push({ stepId, correct, text: correct ? question.correctFeedback : question.incorrectFeedback })
    }
  } else {
    for (const { stepId, feedback: text } of quiz.questions) {
      if (text && selectedChoiceIds(answers[stepId]).length) feedback.push({ stepId, text })
    }
  }
  const outcome = quiz.mode === 'personality' ? quiz.outcomes.find(item => item.id === result.outcomeId) : undefined
  return { score: result.score, ...(result.passed !== undefined ? { passed: result.passed } : {}), ...(outcome ? { outcome } : {}), feedback }
}
