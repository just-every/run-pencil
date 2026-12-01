import type { FlowStep, PublicFlow } from '../app/api'
import { calculationInputs } from './calculationInputs'
import type { Calculation } from './calculations'
import { formLimits } from './formLimits'
import { retainedPresentation } from './presentationOrder'

export const handoffSearchParam = '__pencil_handoff'
export type FormHandoff = { secondStepId: string; sharedStepIds: string[] }
export type SharedHandoffAnswer = { prompt: string; value: string }

export function handoffSettingsIssue(value: unknown) {
  if (value === undefined) return
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Choose a valid two-person handoff.'
  const { secondStepId, sharedStepIds } = value as FormHandoff
  const validId = (id: unknown) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)
  if (Object.keys(value).sort().join(',') !== 'secondStepId,sharedStepIds' || !validId(secondStepId) ||
    !Array.isArray(sharedStepIds) || sharedStepIds.length > formLimits.questions.perRevision ||
    !sharedStepIds.every(validId) || new Set(sharedStepIds).size !== sharedStepIds.length) {
    return 'Choose a second-section question and distinct earlier questions to share.'
  }
}

export function handoffSections<T extends Pick<FlowStep, 'id' | 'position'>>(steps: T[], secondStepId: string) {
  const start = steps.find(step => step.id === secondStepId)
  if (!start) return { first: [], second: [] }
  return {
    first: steps.filter(step => step.position < start.position),
    second: steps.filter(step => step.position >= start.position),
  }
}

export function sectionCalculations(calculations: readonly Calculation[], stepIds: ReadonlySet<string>) {
  return calculations.filter(calculation => {
    const inputs = calculationInputs(calculations, calculation.id)
    return inputs.hidden.size === 0 && [...inputs.answers].every(id => stepIds.has(id))
  })
}

export function handoffSectionFlow(flow: PublicFlow, handoff: FormHandoff, section: 'first' | 'second'): PublicFlow {
  const sections = handoffSections(flow.steps, handoff.secondStepId)
  const steps = sections[section]
  const ids = new Set(steps.map(step => step.id))
  if (section === 'first') {
    const boundary = sections.second[0]
    if (boundary) steps.push({
      ...boundary, kind: 'completion', questionType: null, questionSettings: null,
      prompt: 'First section saved', helperText: null, required: false, nextStepId: null,
    })
  }
  return {
    ...flow,
    steps,
    choices: flow.choices.filter(choice => ids.has(choice.stepId)),
    branchRules: flow.branchRules.filter(rule => ids.has(rule.sourceStepId)),
    presentation: flow.presentation && retainedPresentation(flow.presentation, [...ids]),
  }
}
