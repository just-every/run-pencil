import { validateAnswerRecall } from '../../shared/answerRecall'
import { conditionTests } from '../../shared/conditions'
import { handoffSections, sectionCalculations, type FormHandoff } from '../../shared/formHandoff'
import { screenLayout, visibilityCondition } from '../../shared/screenLayout'
import type { AuthoringDraft } from './authoring'

export function handoffPublicationIssues(draft: Pick<AuthoringDraft, 'formSettings' | 'steps' | 'choices' | 'branchRules'>) {
  const settings = draft.formSettings
  const handoff = settings?.handoff
  if (!handoff) return []
  const { secondStepId, sharedStepIds } = handoff
  const { first, second } = handoffSections(draft.steps, secondStepId)
  const firstIds = new Set(first.map(step => step.id))
  const secondIds = new Set(second.map(step => step.id))
  const secondOperands = new Set([...secondIds,
    ...sectionCalculations(settings.calculations ?? [], secondIds).map(calculation => `variable:${calculation.id}`),
  ])
  const boundary = second.find(step => step.id === secondStepId)
  const issues: Array<{ stepId: string; reason: string }> = []
  const issue = (reason: string, stepId = secondStepId) => issues.push({ stepId, reason })

  if (!first.some(step => step.kind === 'question') || boundary?.kind !== 'question' || visibilityCondition(boundary)) {
    issue('A two-person form needs a question in the first section and an always-visible question to start the second section.')
  }
  if (sharedStepIds.some(id => !first.some(step => step.id === id && step.kind === 'question'))) {
    issue('Only first-section questions can be shared with the second respondent.')
  }
  if (settings.partialResponses || settings.quiz || draft.steps.some(step => step.questionType === 'file_upload' || step.questionType === 'signature')) {
    issue('Two-person forms cannot use automatic partial capture, quiz scoring, file uploads or signatures.')
  }
  if (settings.access || settings.identityMode === 'identified' || settings.hiddenFields.length || settings.prefill?.length ||
      settings.responseEdits?.enabled || settings.confirmation?.enabled || settings.marketing ||
      draft.steps.some(step => step.kind === 'payment' || step.questionSettings?.redirect)) {
    issue('Two-person forms use open collection links. Remove restricted access, identified links, hidden fields, prefill, response editing, confirmation email, email marketing, payments and completion redirects before publishing.')
  }
  const crosses = (source: string, destination: string) => firstIds.has(source)
    ? secondIds.has(destination) && destination !== secondStepId
    : firstIds.has(destination)
  for (const step of draft.steps) {
    if (firstIds.has(step.id) && step.kind === 'completion' || step.nextStepId && crosses(step.id, step.nextStepId) ||
        secondIds.has(step.id) && step.kind === 'welcome') {
      issue('Every first-section path must reach the second-section start, and second-section paths must stay in that section.', step.id)
    }
    if (screenLayout(step)?.questionIds.some(id => firstIds.has(step.id) !== firstIds.has(id))) {
      issue('A question group or page must stay in one section.', step.id)
    }
    const condition = visibilityCondition(step)
    if (secondIds.has(step.id) && condition && conditionTests(condition).some(test => !secondOperands.has(test.stepId))) {
      issue('Second-section visibility conditions must use second-section questions.', step.id)
    }
  }
  for (const rule of draft.branchRules) {
    if (crosses(rule.sourceStepId, rule.destinationStepId)) issue('A branch must stay in its section or lead to the second-section start.', rule.sourceStepId)
    if (secondIds.has(rule.sourceStepId) && rule.condition && conditionTests(rule.condition).some(test => !secondOperands.has(test.stepId))) {
      issue('Second-section branch conditions must use second-section questions.', rule.sourceStepId)
    }
  }
  if (boundary) {
    const suffix = { steps: second, choices: draft.choices.filter(choice => secondIds.has(choice.stepId)), branchRules: draft.branchRules.filter(rule => secondIds.has(rule.sourceStepId)), formSettings: settings }
    for (const recall of validateAnswerRecall(suffix)) issue('Second-section answer recall must use second-section questions.', recall.stepId)
  }
  return issues
}

export function remapHandoff(handoff: FormHandoff, stepIds: ReadonlyMap<string, string>): FormHandoff {
  return {
    secondStepId: stepIds.get(handoff.secondStepId) ?? handoff.secondStepId,
    sharedStepIds: handoff.sharedStepIds.map(id => stepIds.get(id) ?? id),
  }
}
