import { completionReceipt } from './receipt'
import { quizReceipt } from '../../shared/quiz'
import { completedPartialPath, partialInvitationSessionToken, type PartialAdvance } from './partial-capture'
import { isSurveyGrant, readSurveyGrant, SurveyGrantError } from '../embedding'
import type { PublicFlow } from '../../app/api'
import { cleanupAttachments, stageAttachments } from './attachments/storage'
import { validateAttachments, type AttachmentInput } from './attachments/validate'
import { withQuestionImageUrls, identityContext, identitySessionToken, readIdentityLink, type IdentityInput } from '../flows'
import { handoffSections } from '../../shared/formHandoff'
import { HandoffService, type HandoffInput } from './handoff-service'
import { responseAbuseReason } from './response-abuse'
import { hasStraightLinedMatrix } from '../../shared/responseQuality'
import { consentRecords } from '../../shared/marketingConsent'
import { closedFlowFor } from '../../shared/closedFlow'
import { issuePrefillProof, readPrefillProof } from './prefillProof'
import { resolvePrefills, prefillMarkers } from '../../shared/knownDataPrefill'
import { presentationOrder, presentFlow, retainedPresentation, type PresentationOrder } from '../../shared/presentationOrder'
import type { RestrictedAccess } from '../restricted-access'
import { completionRedirect } from '../../shared/completionRedirect'
import { formAnswerContext, variableAnswers } from '../../shared/calculationContext'
import { evaluateCalculations } from '../../shared/calculations'
import { formSettings, hiddenAnswers, type ResponseContext } from '../../shared/hiddenFields'
import { issueLoadTime, verifyLoadTime } from '../traffic'
import { type CollectorService } from '../collectors'
import { collectorFlowFailure } from './collectorFailure'
import { runtimeAnswerValue, storedAnswerValue } from './answerStorage'
import { signatureEvidence } from './signatures'
import { revisionReviewEnabled, revisionBranchSelection, type BranchSelection } from '../../shared/flowPolicies'
import manifest from '../../../../seed.json' with { type: 'json' }
import { visibilityCondition } from '../../shared/screenLayout'
import { evaluateCondition } from '../../shared/conditions'
import { answerIssue, isUnanswered } from '../../shared/answers'
import { ulid } from 'ulid'
import { publicSteps, publicChoices, publicRules, questionSettings, resolveNextStep, type FlowRepository, type StoredBranchRule, type StoredChoice, type StoredStep } from '../flows'
import { FlowClosedError, NotFoundError, RateLimitError, SessionUnavailableError, ValidationError } from '../../shared/errors'
import type { ResponseRepository } from './repository'
import { validatePathAnswers } from './path'
import type { PaymentResponses } from './payment-responses'

type DeviceClass = 'mobile' | 'tablet' | 'desktop'
type PublicSource = 'direct' | 'embed'
type AnswerInput = { stepId: string; value: unknown }

const sessionRetentionMilliseconds = manifest.limits.respondentSessions.retentionDays * 24 * 60 * 60 * 1000

export class ResponseService {
  private readonly handoffs: HandoffService

  constructor(
    private readonly flowRepository: FlowRepository,
    private readonly repository: ResponseRepository,
    private readonly collectors: CollectorService,
    private readonly loadTimeSecret: string,
    private readonly access:RestrictedAccess,
    readonly payments: PaymentResponses,
    private readonly assets: { db: D1Database; bucket: R2Bucket },
  ) { this.handoffs = new HandoffService(flowRepository, repository, collectors, loadTimeSecret) }

  async ensureSampleResponses(input: {
    workspaceId: string
    flowId: string
    revisionId: string
    sessions: Array<{ id: string; source: 'direct' | 'embed' | 'invitation'; deviceClass: DeviceClass; furthestStepId: string | null; completedAt: string | null; expiresAt: string; createdAt: string; updatedAt: string }>
    responses: Array<{ id: string; sessionId: string; idempotencyKey: string; completedAt: string; answers: Array<{ id: string; stepId: string; value: unknown }> }>
    counter: { id: string; starts: number; completions: number; totalCompletionMilliseconds: number; mobileStarts: number; tabletStarts: number; desktopStarts: number; createdAt: string; updatedAt: string }
  }) {
    await this.repository.ensureMetricCounter({ ...input.counter, revisionId: input.revisionId })
    for (const session of input.sessions.filter((entry) => !input.responses.some((response) => response.sessionId === entry.id))) {
      await this.repository.ensureSession({
        ...session,
        revisionId: input.revisionId,
        sessionTokenHash: `sample-${session.id}`,
        metricFoldedAt: null,
        completionOutcome: session.completedAt ? 'released' : null,
      })
    }
    for (const response of input.responses) {
      await this.repository.ensureResponse({
        id: response.id,
        source: input.sessions.find((session) => session.id === response.sessionId)?.source ?? 'unknown',
        startedAt: input.sessions.find((session) => session.id === response.sessionId)?.createdAt ?? null,
        workspaceId: input.workspaceId,
        flowId: input.flowId,
        revisionId: input.revisionId,
        sessionId: response.sessionId,
        sessionTokenHash: `sample-${response.sessionId}`,
        idempotencyKey: response.idempotencyKey,
        state: 'released',
        quarantineReason: null,
        releasedAt: response.completedAt,
        releasedByOperatorId: null,
        completionMilliseconds: 0,
        completedAt: response.completedAt,
        createdAt: response.completedAt,
        updatedAt: response.completedAt,
      })
      for (const answer of response.answers) {
        await this.repository.ensureAnswer({
          id: answer.id,
          responseId: response.id,
          stepId: answer.stepId,
          valueJson: JSON.stringify(answer.value),
          createdAt: response.completedAt,
          updatedAt: response.completedAt,
        })
      }
    }
  }

  async resolveIdentityContext(context: NonNullable<Awaited<ReturnType<ResponseRepository['findSubmissionContext']>>>, input: IdentityInput & {sessionToken:string}) {
    const {flow,revision}=context
    // Survey grants bind to the revision at session admission. Public identifying links still retire on republish.
    const useCurrent = !isSurveyGrant(input.identityLink) && (input.identityLink || input.sessionToken.startsWith('i.'))
    const boundRevision = useCurrent ? await this.flowRepository.findCurrentPublishedRevision(flow.id) : revision
    return identityContext(this.loadTimeSecret,{workspaceId:flow.workspaceId,flowId:flow.id,revisionId:boundRevision?.id ?? ''},formSettings(revision.formSettingsJson),input,input.sessionToken)
  }

  async sessionAccessIdentity(sessionId:string,settings:import('../../shared/hiddenFields').FormSettings){return this.access.sessionIdentity(sessionId,settings)}

  async expireSessions(now: string, limit: number) { return this.repository.foldExpiredSessions(now, limit) }

  async expireRateWindows(now: string, limit: number) { return this.repository.purgeExpiredRateWindows(now, limit) }

  async enforcePublicRequestRateLimit(input: { clientAddress: string | undefined; scope: 'request' | 'session' | 'submission' | 'question-image' }) {
    const now = new Date()
    const windowStartedAt = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString()
    const expiresAt = new Date(new Date(windowStartedAt).getTime() + 60 * 1000).toISOString()
    // Keep image downloads from exhausting the limit for starting or submitting a response.
    const image = input.scope === 'question-image'
    const addressHash = await this.hash(`${image ? 'question-image-rate' : 'public-rate'}:${input.clientAddress || 'unknown'}`)
    const limits = manifest.limits.publicRateLimits
    const limit = image ? limits.questionImagesPerIpPerMinute
      : input.scope === 'submission' ? limits.finalSubmissionsPerIpPerMinute : limits.requestsPerIpPerMinute
    const admitted = await this.repository.incrementPublicRateLimit({ scope: input.scope === 'question-image' ? 'request' : input.scope, addressHash, windowStartedAt, expiresAt, limit, now: now.toISOString() })
    if (!admitted) throw new RateLimitError()
  }

  async invitationFlow(token: string, accessToken?:string) {
    const invitation = await this.repository.findInvitation(token)
    if (!invitation) throw new NotFoundError('This invitation is no longer available.')
    const revision = await this.flowRepository.findRevisionById(invitation.revisionId)
    const flow = revision && await this.flowRepository.findFlow(revision.flowId)
    if (!flow || !revision || flow.status === 'archived') throw new NotFoundError('This invitation is no longer available.')
    const expired = revision.deadlineAt && Date.parse(revision.deadlineAt) <= Date.now()
    if (expired) await this.flowRepository.closeExpiredRevision(revision.id, new Date().toISOString())
    if (flow.status === 'draft' || revision.admissionClosedAt || expired || await this.targetReached(revision)) throw new FlowClosedError(closedFlowFor(revision, flow.slug))
    const collector = await this.collectors.requireInvitationOpen(flow.id, token)
      .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
    await this.access.require(formSettings(revision.formSettingsJson),revision.id,revision.title,flow.slug,accessToken)
    const { steps, choices, rules } = await this.flowRepository.getRevisionGraph(revision.id)
    const prefilledAnswers = invitation.responseStatus === 'completed' ? {} : resolvePrefills(formSettings(revision.formSettingsJson).prefill ?? [], await this.repository.invitationFields(invitation.id), publicSteps(steps), publicChoices(steps,choices))
    const completedResponse = invitation.responseStatus === 'completed' && formSettings(revision.formSettingsJson).quiz
      ? await this.repository.findResponseByParticipant(invitation.id) : undefined
    const completed = completedResponse && await completionReceipt(this.flowRepository, this.repository, completedResponse)
    const prefillProof = formSettings(revision.formSettingsJson).prefill?.length ? await issuePrefillProof(this.loadTimeSecret,{participantId:invitation.id,revisionId:revision.id,answers:prefilledAnswers}) : undefined
    return { invitation, collector, flow, revision, steps, choices, rules, publicFlow: await withQuestionImageUrls(presentFlow({ formSettings: formSettings(revision.formSettingsJson), reviewBeforeSubmit: revisionReviewEnabled(revision.policySnapshotJson), branchSelection: revisionBranchSelection(revision.policySnapshotJson), flow: { id: flow.id, slug: flow.slug, title: revision.title }, revision: { id: revision.id, number: revision.number, publishedAt: revision.publishedAt, deadlineAt: revision.deadlineAt, targetCompletedResponses: revision.targetCompletedResponses }, steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules), prefilledAnswers, prefillProof, identity: 'identified' as const, completedStepId: invitation.responseStatus === 'completed' ? completed?.completionStepId ?? invitation.completionStepId : null, ...(completed?.quiz ? { completedQuiz: completed.quiz } : {}) }), flow.workspaceId, this.loadTimeSecret) }
  }

  async surveyDocument<T extends PublicFlow>(flow: T, workspaceId: string, token: string, origin: string) {
    const grant = await readSurveyGrant(this.loadTimeSecret, { workspaceId, flowId: flow.flow.id, revisionId: flow.revision.id }, token)
    if (origin !== grant.origin) throw new SurveyGrantError()
    const mappings = flow.formSettings?.prefill ?? []
    const prefilledAnswers = grant.contactId && mappings.length
      ? resolvePrefills(mappings, await this.repository.surveyContactFields(workspaceId, grant.contactId), flow.steps, flow.choices)
      : {}
    const prefillProof = mappings.length
      ? await issuePrefillProof(this.loadTimeSecret, { participantId: grant.id, revisionId: flow.revision.id, answers: prefilledAnswers })
      : undefined
    return { ...flow, identityLink: token, survey: true, hiddenContext: grant.context, prefilledAnswers, prefillProof }
  }

  async startPublicSession(input: { slug: string; deviceClass: DeviceClass; source: PublicSource; clientAddress?: string; invitationToken?: string; collectorKey?: string; accessToken?:string; presentation?:PresentationOrder; identityLink?: string }) {
    if (input.invitationToken && input.collectorKey !== undefined) throw new ValidationError('An invitation uses its original collector; remove the collection-link override.')
    await this.enforcePublicRequestRateLimit({ clientAddress: input.clientAddress, scope: 'session' })
    const invitationContext = input.invitationToken ? await this.invitationFlow(input.invitationToken,input.accessToken) : undefined
    if (invitationContext && invitationContext.flow.slug !== input.slug) throw new NotFoundError('This invitation belongs to another flow.')
    if (invitationContext?.invitation.responseStatus === 'completed') throw new ValidationError('This invitation has already completed its response.')
    const { flow, revision, steps, choices, rules } = invitationContext ?? await this.publicRevision(input.slug, input.collectorKey)
    if (formSettings(revision.formSettingsJson).handoff && (invitationContext || input.identityLink)) {
      throw new ValidationError('Start this two-person form from its open collection link.')
    }
    if (input.identityLink) {
      if (invitationContext) throw new ValidationError('An invitation cannot replace its identity with a public identifying link.')
      const scope = { workspaceId: flow.workspaceId, flowId: flow.id, revisionId: revision.id }
      if (isSurveyGrant(input.identityLink)) {
        if (input.source !== 'embed' || input.collectorKey) throw new SurveyGrantError()
        await readSurveyGrant(this.loadTimeSecret, scope, input.identityLink)
      } else {
        await readIdentityLink(this.loadTimeSecret, input.identityLink, scope, formSettings(revision.formSettingsJson))
      }
    }
    const collector = invitationContext?.collector ?? await this.collectors.requireOpen(flow.id, input.source, input.collectorKey)
      .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
    const settings = formSettings(revision.formSettingsJson)
    const grant=await this.access.require(settings,revision.id,revision.title,flow.slug,input.accessToken)
    let presentation:PresentationOrder
    try { presentation=presentationOrder({steps:publicSteps(steps),choices:publicChoices(steps,choices)},input.presentation) } catch(error) { throw new ValidationError((error as Error).message) }
    const firstStep = steps[0]
    if (!firstStep) throw new ValidationError('This published flow has no first screen.')
    const now = new Date()
    const nonce = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
    const token = invitationContext && settings.partialResponses === true
      ? await partialInvitationSessionToken(nonce, invitationContext.invitation.id)
      : await identitySessionToken(nonce, input.identityLink)
    const session = {
      id: ulid(),
      presentationJson:JSON.stringify(presentation),
      revisionId: revision.id,
      source: invitationContext ? 'invitation' as const : collector.systemSource === 'direct' || collector.systemSource === 'embed' ? collector.systemSource : input.source,
      participantId: invitationContext?.invitation.id ?? null,
      deviceClass: input.deviceClass,
      furthestStepId: firstStep.stableId,
      sessionTokenHash: await this.hash(token),
      completedAt: null,
      metricFoldedAt: null,
      completionOutcome: null,
      expiresAt: new Date(now.getTime() + sessionRetentionMilliseconds).toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      workspaceId: flow.workspaceId,
      flowId: flow.id,
      deadlineAt: revision.deadlineAt,
      targetCompletedResponses: revision.targetCompletedResponses,
    }
    const created = await this.repository.createSession({ ...session, collectorId: collector.id })
    if (!created) {
      if (revision.deadlineAt && Date.parse(revision.deadlineAt) <= Date.now()) await this.flowRepository.closeExpiredRevision(revision.id, new Date().toISOString())
      const latest = await this.flowRepository.findFlowWithCurrentPublishedRevision(input.slug)
      if (latest?.flow.status !== 'open' || latest.revision?.admissionClosedAt || (latest.revision?.deadlineAt && Date.parse(latest.revision.deadlineAt) <= Date.now()) || (latest?.revision && await this.targetReached(latest.revision))) throw new FlowClosedError({ title: latest?.revision?.title ?? revision.title, slug: flow.slug })
      await this.collectors.requireByIdOpen(flow.workspaceId, flow.id, collector.id, session.source)
        .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
      throw new ValidationError('This form changed before you began. Please start again using the current version.')
    }
    await this.access.bindSession(session.id,grant)
    return { sessionId: session.id, sessionToken: token, loadTime: await issueLoadTime(this.loadTimeSecret, revision.id), revisionId: revision.id, flowId: flow.id, flow: await withQuestionImageUrls(presentFlow({ ...(invitationContext ? {prefillProof:invitationContext.publicFlow.prefillProof,prefilledAnswers:invitationContext.publicFlow.prefilledAnswers} : {}), formSettings: formSettings(revision.formSettingsJson), reviewBeforeSubmit: revisionReviewEnabled(revision.policySnapshotJson), branchSelection: revisionBranchSelection(revision.policySnapshotJson), flow: { id: flow.id, slug: flow.slug, title: revision.title }, revision: { id: revision.id, number: revision.number, publishedAt: revision.publishedAt, deadlineAt: revision.deadlineAt, targetCompletedResponses: revision.targetCompletedResponses }, steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules) }, presentation), flow.workspaceId, this.loadTimeSecret) }
  }

  async advancePublicSession(input: { slug: string; sessionId: string; sessionToken: string; stepId: string; partial?: PartialAdvance }) {
    const tokenHash = await this.hash(input.sessionToken)
    const partial = input.partial && await this.preparePartial(input, tokenHash, input.partial)
    const progress = { slug: input.slug, sessionId: input.sessionId, sessionTokenHash: tokenHash,
      stepStableId: partial?.lastStepId ?? input.stepId, now: new Date().toISOString() }
    const capture = partial?.captureAllowed ? partial : undefined
    if (!await this.repository.advanceSession(progress, capture)) {
      const context = await this.repository.findSubmissionContext(input.sessionId, tokenHash)
      if (!context || context.session.completedAt || context.session.expiresAt <= new Date().toISOString()) throw new SessionUnavailableError()
      // Retention can erase the snapshot after validation. The session can
      // still move forward and submit, but may not recreate the erased copy.
      if (capture && context.session.partialCaptureEnded && await this.repository.advanceSession(progress)) return
      if (capture) throw new FlowClosedError({ title: context.revision.title, slug: context.flow.slug })
      throw new ValidationError('This screen is not part of your response session.')
    }
  }

  async startHandoff(input: HandoffInput & { clientAddress?: string }) {
    await this.enforcePublicRequestRateLimit({ clientAddress: input.clientAddress, scope: 'submission' })
    return this.handoffs.startHandoff(input)
  }

  async openHandoff(slug: string, token: string, clientAddress?: string) {
    await this.enforcePublicRequestRateLimit({ clientAddress, scope: 'session' })
    return this.handoffs.openHandoff(slug, token)
  }

  private async preparePartial(input: { slug: string; sessionId: string; sessionToken: string; stepId: string }, tokenHash: string, capture: PartialAdvance) {
    const context = await this.repository.findSubmissionContext(input.sessionId, tokenHash)
    if (!context || context.session.completedAt || context.session.expiresAt <= new Date().toISOString()) throw new SessionUnavailableError()
    const { session, revision, flow } = context
    if (flow.slug !== input.slug) throw new NotFoundError('This flow is not available for responses.')
    const settings = formSettings(revision.formSettingsJson)
    if (settings.partialResponses !== true) throw new ValidationError('This published form does not keep partial responses.')
    const invitation = session.source === 'invitation' && capture.invitationToken ? await this.repository.findInvitation(capture.invitationToken) : undefined
    if (session.source === 'invitation' && (!invitation || invitation.revisionId !== revision.id || invitation.responseStatus === 'completed')) throw new SessionUnavailableError()
    if (invitation) {
      const nonce = input.sessionToken.split('.')[1]
      if (!nonce || await partialInvitationSessionToken(nonce, invitation.id) !== input.sessionToken) throw new SessionUnavailableError()
    }
    try {
      await this.collectors.requireSessionOpen(flow.id, session.id, session.source)
    } catch (error) {
      collectorFlowFailure(error, { title: revision.title, slug: flow.slug })
    }

    const { steps, choices, rules } = await this.flowRepository.getRevisionGraph(revision.id)
    const hiddenContext = await this.resolveIdentityContext(context, { ...capture, sessionToken: input.sessionToken })
    const access = await this.access.sessionIdentity(session.id, settings)
    const order = JSON.parse(session.presentationJson) as Partial<PresentationOrder>
    const result = completedPartialPath({
      steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules),
      branchSelection: revisionBranchSelection(revision.policySnapshotJson), reviewBeforeSubmit: revisionReviewEnabled(revision.policySnapshotJson), formSettings: settings, hiddenContext,
      presentation: { choices: order.choices ?? {}, blocks: order.blocks ?? {} },
    }, input.stepId, capture.answers)

    if (invitation && settings.prefill?.length) {
      const prefills = await readPrefillProof(this.loadTimeSecret, capture.prefillProof ?? '', invitation.id, revision.id)
      prefillMarkers(Object.fromEntries(Object.entries(prefills).filter(([id]) => result.completed.has(id))), result.answers)
    }
    const answers = result.answers.map(answer => ({
      stepId: answer.stepId,
      value: storedAnswerValue(steps.find(step => step.stableId === answer.stepId)!, answer.value),
    }))
    const identityJson = JSON.stringify({
      verifiedEmail: access?.email,
      verifiedSubject: access?.subject,
      hidden: Object.fromEntries(settings.hiddenFields.filter(field => field.category === 'identifying' && Object.hasOwn(hiddenContext.hidden, field.id)).map(field => [field.id, hiddenContext.hidden[field.id]])),
    })
    return {
      revisionId: revision.id, lastStepId: result.lastStepId, participantId: invitation ? invitation.id : null, identityJson, answers,
      captureAllowed: !session.partialCaptureEnded && Date.parse(session.createdAt) + sessionRetentionMilliseconds > Date.now(),
    }
  }

  async submitPublicResponse(input: IdentityInput & { slug: string; sessionId: string; sessionToken: string; idempotencyKey: string; answers: AnswerInput[]; prefillProof?:string; hidden?:Record<string,unknown>; honeypot?: string; loadTime?: string; clientAddress?: string; invitationToken?: string; uploads?: AttachmentInput[] }) {
    await this.enforcePublicRequestRateLimit({ clientAddress: input.clientAddress, scope: 'submission' })
    if (!input.sessionToken) throw new SessionUnavailableError()
    const tokenHash = await this.hash(input.sessionToken)
    // PAY-001: a retry of a payment response resumes its checkout, or replaces a cancelled or expired attempt.
    const settle = (response: NonNullable<Awaited<ReturnType<ResponseRepository['findResponseBySession']>>>) => this.payments.settle(response, input)
    const receipt = async () => {
      const retained = await this.repository.findResponseBySessionToken(input.sessionId, tokenHash)
      if (!retained) return undefined
      const retainedFlow = await this.flowRepository.findFlow(retained.flowId)
      if (!retainedFlow || retainedFlow.slug !== input.slug) throw new NotFoundError('This response does not belong to the requested flow.')
      if (retained.idempotencyKey === input.idempotencyKey) return settle(retained)
      throw new ValidationError('This response session has already been completed.')
    }
    const retained = await receipt()
    if (retained) return retained
    const context = await this.repository.findSubmissionContext(input.sessionId, tokenHash)
    if (!context || context.session.expiresAt <= new Date().toISOString()) {
      const concurrent = await receipt()
      if (concurrent) return concurrent
      throw new SessionUnavailableError()
    }
    const { session, revision, flow } = context
    if (flow.slug !== input.slug) throw new NotFoundError('This flow is not available for responses.')
    const invitation = session.source === 'invitation' && input.invitationToken ? await this.repository.findInvitation(input.invitationToken) : undefined
    if (session.source === 'invitation' && (!invitation || invitation.revisionId !== revision.id)) throw new SessionUnavailableError()
    const existing = await this.repository.findResponseBySession(session.id)
    if (existing) {
      if (existing.idempotencyKey === input.idempotencyKey) return settle(existing)
      throw new ValidationError('This response session has already been completed.')
    }
    // RESP-008 on a payment form: an invitation admits one paid response, so its unpaid response is replaced, not duplicated.
    const invited = invitation && await this.repository.findResponseByParticipant(invitation.id)
    const invitedPayment = invited && await this.payments.payments.forResponse(invited.id)
    if (invited && invitedPayment && invitedPayment.state !== 'paid' && invitedPayment.state !== 'refunded') return this.payments.replace(invited, invitedPayment, input, { sessionId: session.id, sessionTokenHash: tokenHash })

    try {
      const collector = await this.collectors.requireSessionOpen(flow.id, session.id, session.source)
      if (invitation && input.invitationToken) {
        const invitedCollector = await this.collectors.requireInvitationOpen(flow.id, input.invitationToken)
        if (invitedCollector.id !== collector.id) throw new SessionUnavailableError()
      }
    } catch (error) {
      const concurrent = await receipt()
      if (concurrent) return concurrent
      collectorFlowFailure(error, { title: revision.title, slug: flow.slug })
    }

    const loadedAt = await verifyLoadTime(this.loadTimeSecret, revision.id, input.loadTime ?? '')

    const { steps, choices, rules } = await this.flowRepository.getRevisionGraph(revision.id)
    const settings = formSettings(revision.formSettingsJson)
    const handoff = settings.handoff ? await this.repository.handoffs.byToken(tokenHash, input.slug, new Date().toISOString()) : undefined
    const firstAnswers = handoff?.session_id === session.id ? await this.repository.handoffs.firstSectionAnswers(handoff) : null
    if (settings.handoff && !firstAnswers) {
      const concurrent = await receipt()
      if (concurrent) return concurrent
      throw new ValidationError('The first section must be handed off before this response can be submitted.')
    }
    if (settings.handoff) {
      const { second } = handoffSections(publicSteps(steps), settings.handoff.secondStepId)
      const allowed = new Set(second.filter(step => step.kind === 'question').map(step => step.id))
      if (input.answers.some(answer => !allowed.has(answer.stepId))) {
        throw new ValidationError('The continuation link can answer only second-section questions.')
      }
    }
    const answers = firstAnswers ? [...firstAnswers, ...input.answers] : input.answers
    const hiddenContext = await this.resolveIdentityContext(context,input)
    const accessIdentity=await this.access.sessionIdentity(session.id,settings)
    if(accessIdentity?.email){hiddenContext.verifiedEmail=accessIdentity.email;hiddenContext.identityMode='identified'}
    if(accessIdentity?.subject){hiddenContext.verifiedSubject=accessIdentity.subject;hiddenContext.identityMode='identified'}
    if(invitation) hiddenContext.identityMode='identified'
    const { accepted: acceptedAnswers, completionStepId, reachedStepIds, paymentStepId, quiz } = validatePathAnswers(steps, choices, rules, answers, revisionBranchSelection(revision.policySnapshotJson),hiddenAnswers(hiddenContext),settings)
    const surveyGrant = input.identityLink && isSurveyGrant(input.identityLink) && settings.prefill?.length
      ? await readSurveyGrant(this.loadTimeSecret, { workspaceId: flow.workspaceId, flowId: flow.id, revisionId: revision.id }, input.identityLink)
      : undefined
    const prefillOwner = invitation?.id ?? surveyGrant?.id
    if (prefillOwner && settings.prefill?.length) {
      const prefills = await readPrefillProof(this.loadTimeSecret, input.prefillProof ?? '', prefillOwner, revision.id)
      const onPath = Object.fromEntries(Object.entries(prefills).filter(([id])=>reachedStepIds.includes(id)))
      const markers = prefillMarkers(onPath,acceptedAnswers)
      if(Object.keys(markers).length) hiddenContext.prefill = markers
    }
    const acceptedValues = Object.fromEntries(acceptedAnswers.map(answer => [answer.stepId, answer.value]))
    if (settings.calculations?.length) hiddenContext.calculations = evaluateCalculations(settings.calculations, acceptedValues, hiddenContext.hidden)
    if (quiz) hiddenContext.quiz = quiz
    const order=JSON.parse(session.presentationJson) as Partial<PresentationOrder>
    const presentedOrder=retainedPresentation({choices:order.choices ?? {},blocks:order.blocks ?? {}},reachedStepIds)
    if(Object.keys(presentedOrder.choices).length || Object.keys(presentedOrder.blocks).length) hiddenContext.presentedOrder=presentedOrder
    const now = new Date().toISOString()
    const consents = consentRecords(settings.marketing, steps.map(step => ({ id: step.stableId, questionType: step.questionType, questionSettings: step.questionSettingsJson ? JSON.parse(step.questionSettingsJson) : null })), acceptedAnswers, now)
    if (consents.length) hiddenContext.consents = consents
    const responseId = ulid()
    const payment = paymentStepId ? await this.payments.attempt(responseId, 1, steps, choices, { paymentStepId, completionStepId, accepted: acceptedAnswers }, hiddenContext.calculations ?? {}) : undefined
    const elapsed = Math.max(0, Date.now() - loadedAt)
    const abuseReason = responseAbuseReason(input.honeypot, elapsed)
    const quarantineReason = abuseReason === 'honeypot' ? abuseReason : handoff?.quarantine_reason ?? abuseReason ??
      (settings.responseQuality?.straightLining && hasStraightLinedMatrix(publicSteps(steps), publicChoices(steps, choices), acceptedAnswers) ? 'matrix-straight-lining' : null)
    const state = quarantineReason ? 'quarantined' as const : 'released' as const
    const stored = acceptedAnswers.map(answer => ({ stepId: answer.stepId, value: storedAnswerValue(steps.find(step => step.stableId === answer.stepId)!, answer.value) }))
    const signatures = await signatureEvidence(steps, revision.id, acceptedAnswers, stored, now)
    const files = await validateAttachments(steps, acceptedAnswers, input.uploads ?? [])
    const { db, bucket } = this.assets
    const scope = { workspaceId: flow.workspaceId, flowId: flow.id, responseId }
    const attachments = await stageAttachments(db, bucket, scope, files)
    const created = await this.repository.createCompletedResponse({
      attachments,
      response: {
        id: responseId,
        contextJson: JSON.stringify(hiddenContext),
        participantId: invitation ? invitation.id : null,
        workspaceId: flow.workspaceId,
        flowId: flow.id,
        revisionId: revision.id,
        sessionId: session.id,
        sessionTokenHash: tokenHash,
        idempotencyKey: input.idempotencyKey,
        state,
        quarantineReason,
        releasedAt: state === 'released' ? now : null,
        releasedByOperatorId: null,
        completionMilliseconds: elapsed,
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      answers: stored.map(answer => ({ id: ulid(), responseId, stepId: answer.stepId, valueJson: JSON.stringify(answer.value), createdAt: now, updatedAt: now })),
      signatures,
      sessionTokenHash: tokenHash,
      completedAt: now,
      completionMilliseconds: elapsed,
      reachedStepIds,
      completionStepId,
      payment,
    })
    if (!created) {
      if (attachments.length) await cleanupAttachments(db, bucket, { ...scope, staged: true })
      const concurrent = await this.repository.findResponseBySession(session.id)
      if (concurrent?.idempotencyKey === input.idempotencyKey) return settle(concurrent)
      const [latestFlow, latestRevision] = await Promise.all([this.flowRepository.findFlow(flow.id), this.flowRepository.findRevisionById(revision.id)])
      const expired = latestRevision?.deadlineAt && Date.parse(latestRevision.deadlineAt) <= Date.now()
      if (expired) await this.flowRepository.closeExpiredRevision(revision.id, new Date().toISOString())
      if (!latestFlow || !['open', 'closed'].includes(latestFlow.status) || latestRevision?.admissionClosedAt || expired || (latestRevision && await this.targetReached(latestRevision))) throw new FlowClosedError(closedFlowFor(revision, flow.slug))
      const remaining = await this.repository.findSubmissionContext(session.id, tokenHash)
      if (!remaining || remaining.session.expiresAt <= new Date().toISOString()) throw new SessionUnavailableError()
      await this.collectors.requireSessionOpen(flow.id, session.id, session.source)
        .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
      throw new ValidationError('This response session has already completed or cannot accept this submission.')
    }
    // PAY-001: the response is committed with payment pending; the respondent now pays on Stripe Checkout.
    if (payment) return this.payments.checkoutReceipt({ id: responseId, state }, flow.slug, false)
    const redirectUrl = completionRedirect({steps:publicSteps(steps),choices:publicChoices(steps,choices),branchRules:publicRules(rules),formSettings:settings,hiddenContext},completionStepId,acceptedValues)
    return { responseId, idempotent: false, disposition: state, completionStepId, redirectUrl: state === 'released' ? redirectUrl : null, ...(quiz ? { quiz: quizReceipt(settings.quiz, quiz, acceptedValues) } : {}) }
  }

  async releaseQuarantinedResponse(input: { workspaceId: string; responseId: string; operatorId: string }) {
    const released = await this.repository.releaseQuarantinedResponse({ ...input, now: new Date().toISOString() })
    if (!released) throw new NotFoundError('The requested quarantined response does not exist.')
  }

  async deleteQuarantinedResponse(input: { workspaceId: string; responseId: string; operatorId: string }) {
    const deleted = await this.repository.deleteQuarantinedResponse({ ...input, now: new Date().toISOString() })
    const cleaned = await this.cleanupErasure(input)
    if (!deleted && !cleaned) throw new NotFoundError('The requested quarantined response does not exist.')
  }

  async eraseReleasedResponse(input: { workspaceId: string; responseId: string; operatorId: string; sessionId?: string }) {
    const erased = await this.repository.eraseReleasedResponse({ ...input, now: new Date().toISOString() })
    const cleaned = await this.cleanupErasure(input)
    if (!erased && !cleaned) throw new NotFoundError('The requested released response does not exist.')
  }

  private cleanupErasure(input: { workspaceId: string; responseId: string }) {
    return cleanupAttachments(this.assets.db, this.assets.bucket, input)
  }

  async listQuarantinedResponses(input: { workspaceId: string; revisionId: string }) {
    return this.repository.listQuarantined(input.workspaceId, input.revisionId)
  }

  private async targetReached(revision: { id: string; targetCompletedResponses: number | null }) {
    return revision.targetCompletedResponses !== null && await this.repository.countAdmittedResponses(revision.id) >= revision.targetCompletedResponses
  }

  private async publicRevision(slug: string, collectorKey?: string) {
    const resolved = await this.flowRepository.getPublicSnapshot(slug, collectorKey)
    const flow = resolved?.flow
    if (!flow || flow.status === 'draft' || flow.status === 'archived') throw new NotFoundError('This flow is not available for responses.')
    const revision = resolved?.revision
    if (!revision) throw new NotFoundError('This flow has no published revision.')
    const expired = revision.deadlineAt && Date.parse(revision.deadlineAt) <= Date.now()
    if (expired) await this.flowRepository.closeExpiredRevision(revision.id, new Date().toISOString())
    if (flow.status !== 'open' || revision.admissionClosedAt || expired || (revision.targetCompletedResponses !== null && resolved.completedResponses >= revision.targetCompletedResponses)) throw new FlowClosedError(closedFlowFor(revision, flow.slug))
    return { flow, revision, steps: resolved.steps, choices: resolved.choices, rules: resolved.rules }
  }

  private async hash(value: string) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return Array.from(new Uint8Array(bytes), (part) => part.toString(16).padStart(2, '0')).join('')
  }
}
