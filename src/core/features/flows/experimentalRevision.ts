import { formSettings } from '../../shared/hiddenFields'
import { revisionBranchSelection, revisionReviewEnabled } from '../../shared/flowPolicies'
import type { FlowRepository } from './repository'
import { publicChoices, publicRules, publicSteps } from './serialization'

/** Compare the immutable respondent experience with just the proposed edit normalized away. */
export async function experimentalRevisionGraph(repository: FlowRepository, revisionId: string, questionId: string) {
  const [revision, { steps, choices, rules }] = await Promise.all([
    repository.findRevisionById(revisionId), repository.getRevisionGraph(revisionId),
  ])
  if (!revision) return undefined
  return JSON.stringify({
    title: revision.title,
    settings: formSettings(revision.formSettingsJson),
    review: revisionReviewEnabled(revision.policySnapshotJson),
    branchSelection: revisionBranchSelection(revision.policySnapshotJson),
    steps: publicSteps(steps).map(step => step.id === questionId ? { ...step, required: false } : step),
    choices: publicChoices(steps, choices).sort((left, right) => left.stepId.localeCompare(right.stepId) || left.position - right.position),
    rules: publicRules(rules).map(({ id, ...rule }) => rule),
  })
}
