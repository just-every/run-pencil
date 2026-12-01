import { withQuestionImageUrls } from '../flows'
import type { ChoiceOption, FlowStep } from '../../app/api'
import { formattedAnswer, interpolateAnswerRecall } from '../../shared/answerRecall'
import { closedFlowFor } from '../../shared/closedFlow'
import { FlowClosedError, SessionUnavailableError, ValidationError } from '../../shared/errors'
import { revisionBranchSelection } from '../../shared/flowPolicies'
import { handoffSectionFlow, sectionCalculations } from '../../shared/formHandoff'
import { formSettings } from '../../shared/hiddenFields'
import { matrixRows } from '../../shared/matrix'
import { presentFlow, type PresentationOrder } from '../../shared/presentationOrder'
import type { CollectorService } from '../collectors'
import type { FlowRepository } from '../flows'
import { hashResumeValue, respondentBearer, resumedPublicFlow } from '../resuming'
import { issueLoadTime, verifyLoadTime } from '../traffic'
import { collectorFlowFailure } from './collectorFailure'
import { validatePathAnswers, type AnswerInput } from './path'
import { responseAbuseReason } from './response-abuse'
import type { ResponseRepository } from './repository'

type SessionContext = NonNullable<Awaited<ReturnType<ResponseRepository['findSubmissionContext']>>>
export type HandoffInput = {
  slug: string; sessionId: string; sessionToken: string; answers: AnswerInput[]
  loadTime?: string; honeypot?: string
}

function sharedAnswerValue(step: FlowStep, choices: ChoiceOption[], value: unknown, recall: (text: string) => string) {
  if (step.questionType !== 'matrix') return formattedAnswer(step, choices, value, recall)
  const answers = value as Record<string, string | string[]>
  return matrixRows(step.questionSettings).flatMap(row => {
    const selected = answers[row.id]
    if (!selected) return []
    const ids = Array.isArray(selected) ? selected : [selected]
    const labels = ids.map(id => recall(choices.find(choice => choice.id === id)!.label))
    return [`${row.label}: ${labels.join(', ')}`]
  }).join(' · ')
}

export class HandoffService {
  constructor(
    private readonly flowRepository: FlowRepository,
    private readonly repository: ResponseRepository,
    private readonly collectors: CollectorService,
    private readonly loadTimeSecret: string,
  ) {}

  async startHandoff(input: HandoffInput) {
    const now = new Date().toISOString()
    const firstHash = await hashResumeValue(input.sessionToken)
    const requestHash = await respondentBearer(this.loadTimeSecret, 'respondent-handoff-request.v1', input.sessionId, JSON.stringify(input.answers))
    const token = await respondentBearer(this.loadTimeSecret, 'respondent-handoff.v1', input.sessionId, firstHash)
    const tokenHash = await hashResumeValue(token)
    const retry = async () => {
      const row = await this.repository.handoffs.byFirstSession(input.sessionId, firstHash, input.slug, now)
      if (!row) return false
      if (row.request_hash !== requestHash || row.token_hash !== tokenHash) {
        throw new ValidationError('The first section has already been handed off.')
      }
      return true
    }
    if (await retry()) return { token }
    const context = await this.repository.findSubmissionContext(input.sessionId, firstHash)
    if (!context || context.flow.slug !== input.slug) {
      if (await retry()) return { token }
      throw new SessionUnavailableError()
    }
    await this.requireHandoffAdmission(context, now)
    const { revision } = context
    const settings = formSettings(revision.formSettingsJson)
    if (!settings.handoff || context.session.source === 'invitation') {
      throw new ValidationError('This session does not use a two-person handoff.')
    }
    const { steps, choices, rules } = await this.flowRepository.getRevisionGraph(revision.id)
    const { accepted } = validatePathAnswers(steps, choices, rules, input.answers,
      revisionBranchSelection(revision.policySnapshotJson), {}, settings, settings.handoff.secondStepId)
    const loadedAt = await verifyLoadTime(this.loadTimeSecret, revision.id, input.loadTime ?? '')
    const quarantineReason = responseAbuseReason(input.honeypot, Date.now() - loadedAt)
    const created = await this.repository.handoffs.create({
      sessionId: input.sessionId, revisionId: revision.id, firstHash, tokenHash, requestHash,
      answers: JSON.stringify(accepted), quarantineReason, now,
    })
    if (!created && !await retry()) throw new SessionUnavailableError()
    return { token }
  }

  async openHandoff(slug: string, token: string) {
    const now = new Date().toISOString()
    const hash = await hashResumeValue(token)
    const row = await this.repository.handoffs.byToken(hash, slug, now)
    if (row?.response_id) return { state: 'completed' as const }
    if (!row) return { state: 'unavailable' as const }
    const [context, firstAnswers] = await Promise.all([
      this.repository.findSubmissionContext(row.session_id, hash),
      this.repository.handoffs.firstSectionAnswers(row),
    ])
    if (!context || !firstAnswers) {
      const latest = await this.repository.handoffs.byToken(hash, slug, now)
      return { state: latest?.response_id ? 'completed' as const : 'unavailable' as const }
    }
    await this.requireHandoffAdmission(context, now)
    const { flow, revision, session } = context
    const handoff = formSettings(revision.formSettingsJson).handoff
    if (!handoff) throw new SessionUnavailableError()
    const graph = await this.flowRepository.getRevisionGraph(revision.id)
    const full = resumedPublicFlow(flow, revision, graph, false)
    const order = JSON.parse(session.presentationJson) as Partial<PresentationOrder>
    const presented = presentFlow(full, { choices: order.choices ?? {}, blocks: order.blocks ?? {} })
    const second = handoffSectionFlow(presented, handoff, 'second')
    const { handoff: _handoff, ...settings } = presented.formSettings
    const sharedIds = new Set(handoff.sharedStepIds)
    const answers = Object.fromEntries(firstAnswers.map(answer => [answer.stepId, answer.value]))
    const shareableVariables = sectionCalculations(settings.calculations ?? [], sharedIds)
    const shareable = new Set([...sharedIds, ...shareableVariables.map(calculation => `variable:${calculation.id}`)])
    const sharedAnswers = full.steps.filter(step => sharedIds.has(step.id) && Object.hasOwn(answers, step.id)).map(step => {
      const recall = (text: string) => text.includes('{{') ? interpolateAnswerRecall(text, full, answers, step.id, false, id => shareable.has(id)) : text
      return { prompt: recall(step.prompt), value: sharedAnswerValue(step, full.choices.filter(choice => choice.stepId === step.id), answers[step.id], recall) }
    })
    const calculations = sectionCalculations(settings.calculations ?? [], new Set(second.steps.map(step => step.id)))
    return {
      state: 'open' as const, flow: await withQuestionImageUrls({ ...second, formSettings: { ...settings, calculations } }, flow.workspaceId, this.loadTimeSecret), sharedAnswers,
      sessionId: session.id, sessionToken: token, revisionId: revision.id, currentStepId: handoff.secondStepId,
      answers: [], loadTime: await issueLoadTime(this.loadTimeSecret, revision.id),
    }
  }

  private async requireHandoffAdmission({ session, flow, revision }: SessionContext, now: string) {
    if (session.completedAt || session.expiresAt <= now) throw new SessionUnavailableError()
    if (!['open', 'closed'].includes(flow.status) || revision.admissionClosedAt ||
        revision.deadlineAt && revision.deadlineAt <= now || revision.targetCompletedResponses !== null && await this.repository.countAdmittedResponses(revision.id) >= revision.targetCompletedResponses) {
      throw new FlowClosedError(closedFlowFor(revision, flow.slug))
    }
    await this.collectors.requireSessionOpen(flow.id, session.id, session.source)
      .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
  }
}
