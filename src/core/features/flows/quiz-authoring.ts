import type { ChoiceOption, PublicFlow } from '../../app/api'
import { calculationOperands } from '../../shared/calculationInputs'
import { conditionValueValid } from '../../shared/conditionValidation'
import { conditionTests, remapCondition } from '../../shared/conditions'
import { hiddenOperands } from '../../shared/hiddenFields'
import { quizChoiceTypes, quizOperands, quizOutcomeChoices, type QuizSettings } from '../../shared/quiz'
import { quizSettingsIssue } from '../../shared/quizValidation'

export function quizPublicationIssues(quiz: QuizSettings | undefined, flow: Pick<PublicFlow, 'steps' | 'choices' | 'formSettings'>) {
  if (!quiz) return []
  const malformed = quizSettingsIssue(quiz)
  if (malformed) return [{ stepId: 'flow', reason: malformed }]
  const issues: Array<{ stepId: string; reason: string }> = []
  const add = (stepId: string, reason: string) => issues.push({ stepId, reason })
  const unique = (values: string[]) => new Set(values).size === values.length
  if (!unique(quiz.questions.map(question => question.stepId))) add('flow', 'Score each quiz question only once.')
  for (const question of quiz.questions) {
    const step = flow.steps.find(step => step.id === question.stepId && step.kind === 'question')
    if (!step || !quizChoiceTypes.includes(step.questionType ?? '')) {
      add(question.stepId, 'Quiz scoring needs an existing single-choice, multiple-choice or dropdown question.')
      continue
    }
    const choices = flow.choices.filter(choice => choice.stepId === step.id)
    const choiceIds = question.choices.map(choice => choice.choiceId)
    if (!unique(choiceIds) || choiceIds.some(id => !choices.some(choice => choice.id === id))) add(step.id, 'Quiz scoring references a missing or repeated choice.')
  }
  if (quiz.mode === 'graded') {
    for (const question of quiz.questions) {
      const correct = question.choices.filter(choice => choice.correct)
      const multiple = flow.steps.find(step => step.id === question.stepId)?.questionType === 'multiple_choice'
      if (!correct.length || !multiple && correct.length !== 1) add(question.stepId, 'Mark the correct answer or answers for this quiz question.')
    }
    if (!quiz.questions.some(question => question.choices.some(choice => choice.points > 0))) add('flow', 'Award points to at least one quiz choice.')
  } else {
    if (!unique(quiz.outcomes.map(outcome => outcome.id.trim().normalize('NFC').toLowerCase())) ||
      !unique(quiz.outcomes.map(outcome => outcome.label.trim().normalize('NFC').toLowerCase()))) add('flow', 'Use distinct quiz outcomes and names.')
    if (quiz.outcomes.some(outcome => !quiz.questions.some(question => question.choices.some(choice => choice.outcomeId === outcome.id && choice.points > 0)))) add('flow', 'Award points to each personality outcome.')
    for (const question of quiz.questions) {
      if (question.choices.some(choice => choice.outcomeId !== null && !quiz.outcomes.some(outcome => outcome.id === choice.outcomeId))) add(question.stepId, 'Quiz scoring references a missing personality outcome.')
      if (question.choices.some(choice => choice.outcomeId === null && choice.points !== 0)) add(question.stepId, 'Assign an outcome to each personality choice that awards points.')
    }
  }
  const operands = [...flow.steps.filter(step => step.kind === 'question'), ...hiddenOperands(flow.formSettings?.hiddenFields ?? []),
    ...calculationOperands(flow.formSettings?.calculations ?? []), ...quizOperands(quiz)]
  const choices = [...flow.choices, ...quizOutcomeChoices(quiz)]
  quiz.rules.forEach((rule, index) => {
    if (!flow.steps.some(step => step.id === rule.completionStepId && step.kind === 'completion')) add('flow', `Quiz rule ${index + 1} needs an existing completion screen.`)
    for (const [conditionIndex, test] of conditionTests(rule.condition).entries()) {
      const operand = operands.find(step => step.id === test.stepId)
      if (!operand || !conditionValueValid(test, operand, choices)) add('flow', `Quiz rule ${index + 1}, condition ${conditionIndex + 1} uses a missing value, incompatible operator or invalid choice.`)
    }
  })
  return issues
}

export function remapQuiz(quiz: QuizSettings | undefined, steps: ReadonlyMap<string, string>, choices: ReadonlyMap<string, string>, sourceChoices: ChoiceOption[]): QuizSettings | undefined {
  if (!quiz) return undefined
  const choiceOwners = new Map(sourceChoices.map(choice => [choice.id, choice.stepId]))
  const rules = quiz.rules.map(rule => ({
    completionStepId: steps.get(rule.completionStepId) ?? rule.completionStepId,
    condition: remapCondition(rule.condition, steps, choices, choiceOwners),
  }))
  const remapQuestion = <T extends { stepId: string; choices: Array<{ choiceId: string }> }>(question: T): T => ({
    ...question, stepId: steps.get(question.stepId) ?? question.stepId,
    choices: question.choices.map(choice => ({ ...choice, choiceId: choices.get(choice.choiceId) ?? choice.choiceId })),
  })
  return quiz.mode === 'graded' ? { ...quiz, rules, questions: quiz.questions.map(remapQuestion) } : { ...quiz, rules, questions: quiz.questions.map(remapQuestion) }
}
