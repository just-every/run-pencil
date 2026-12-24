import type { TestResponseActor } from './test-response-write'
import { identityContext, identitySessionToken, readIdentityLink, type IdentityInput } from '../flows'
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
import { revisionReviewEnabled, revisionBranchSelection, type BranchSelection } from '../../shared/flowPolicies'
import manifest from '../../../../seed.json' with { type: 'json' }
import { visibilityCondition } from '../../shared/screenLayout'
import { evaluateCondition } from '../../shared/conditions'
import { answerIssue, isUnanswered } from '../../shared/answers'
import { ulid } from 'ulid'
import { publicSteps, publicChoices, publicRules, questionSettings, resolveNextStep, type FlowRepository, type StoredBranchRule, type StoredChoice, type StoredStep } from '../flows'
import { ConflictError, FlowClosedError, NotFoundError, RateLimitError, SessionUnavailableError, ValidationError } from '../../shared/errors'
import type { ResponseRepository } from './repository'
import { validatePathAnswers, type AnswerInput } from './path'
import { uncertainCheckout } from '../payments'
import { leftUnpaid, type PaymentResponses } from './payment-responses'

type DeviceClass = 'mobile' | 'tablet' | 'desktop'
type PublicSource = 'direct' | 'embed'

const sessionRetentionMilliseconds = manifest.limits.respondentSessions.retentionDays * 24 * 60 * 60 * 1000
const minimumFillMilliseconds = manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000

export class ResponseService {
  constructor(
    private readonly flowRepository: FlowRepository,
    private readonly repository: ResponseRepository,
    private readonly collectors: CollectorService,
    private readonly loadTimeSecret: string,
    private readonly access:RestrictedAccess,
    readonly payments: PaymentResponses,
  ) {}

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
    const current = input.identityLink || input.sessionToken.startsWith('i.') ? await this.flowRepository.findCurrentPublishedRevision(flow.id) : revision
    return identityContext(this.loadTimeSecret,{workspaceId:flow.workspaceId,flowId:flow.id,revisionId:current?.id ?? ''},formSettings(revision.formSettingsJson),input,input.sessionToken)
  }

  async sessionAccessIdentity(sessionId:string,settings:import('../../shared/hiddenFields').FormSettings){return this.access.sessionIdentity(sessionId,settings)}

  expireSessionBatch(now: string, limit: number) { return this.repository.foldExpiredSessions(now, limit) }

  async expireSessions(now: string, limit: number) { return (await this.expireSessionBatch(now, limit)).sessions }

  /** PAY-001: refuses the page of a form, or of a link with its own limit, while people who are paying hold every place left. */
  requireFree(flow: { id: string; title: string; slug: string }, collectorId?: string) { return this.repository.requireFree(flow, collectorId) }

  async expireRateWindows(now: string, limit: number) { return this.repository.purgeExpiredRateWindows(now, limit) }

  async enforcePublicRequestRateLimit(input: { clientAddress: string | undefined; scope: 'request' | 'session' | 'submission' }) {
    const now = new Date()
    const windowStartedAt = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString()
    const expiresAt = new Date(new Date(windowStartedAt).getTime() + 60 * 1000).toISOString()
    const addressHash = await this.hash(`public-rate:${input.clientAddress || 'unknown'}`)
    const limit = input.scope === 'submission' ? manifest.limits.publicRateLimits.finalSubmissionsPerIpPerMinute : manifest.limits.publicRateLimits.requestsPerIpPerMinute
    const admitted = await this.repository.incrementPublicRateLimit({ scope: input.scope, addressHash, windowStartedAt, expiresAt, limit, now: now.toISOString() })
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
    if (flow.status === 'draft' || revision.admissionClosedAt || expired || await this.repository.placesGone(flow.id)) throw new FlowClosedError(closedFlowFor(revision, flow.slug))
    const collector = await this.collectors.requireInvitationOpen(flow.id, token)
      .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
    // Whoever answered this invitation already comes back to their own checkout, and the place held by it.
    if (!await this.repository.findResponseByParticipant(invitation.id)) await this.repository.requireFree({ id: flow.id, title: revision.title, slug: flow.slug }, collector.id)
    await this.access.require(formSettings(revision.formSettingsJson),revision.id,revision.title,flow.slug,accessToken)
    const { steps, choices, rules } = await this.flowRepository.getRevisionGraph(revision.id)
    const prefilledAnswers = invitation.responseStatus === 'completed' ? {} : resolvePrefills(formSettings(revision.formSettingsJson).prefill ?? [], await this.repository.invitationFields(invitation.id), publicSteps(steps), publicChoices(steps,choices))
    const prefillProof = formSettings(revision.formSettingsJson).prefill?.length ? await issuePrefillProof(this.loadTimeSecret,{participantId:invitation.id,revisionId:revision.id,answers:prefilledAnswers}) : undefined
    return { invitation, collector, flow, revision, steps, choices, rules, publicFlow: presentFlow({ formSettings: formSettings(revision.formSettingsJson), reviewBeforeSubmit: revisionReviewEnabled(revision.policySnapshotJson), branchSelection: revisionBranchSelection(revision.policySnapshotJson), flow: { id: flow.id, slug: flow.slug, title: revision.title }, revision: { id: revision.id, number: revision.number, publishedAt: revision.publishedAt, deadlineAt: revision.deadlineAt, targetCompletedResponses: revision.targetCompletedResponses }, steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules), prefilledAnswers, prefillProof, identity: 'identified' as const, completedStepId: invitation.responseStatus === 'completed' ? invitation.completionStepId : null }) }
  }

  async startPublicSession(input: { slug: string; deviceClass: DeviceClass; source: PublicSource; clientAddress?: string; invitationToken?: string; collectorKey?: string; accessToken?:string; presentation?:PresentationOrder; identityLink?: string }) {
    if (input.invitationToken && input.collectorKey !== undefined) throw new ValidationError('An invitation uses its original collector; remove the collection-link override.')
    await this.enforcePublicRequestRateLimit({ clientAddress: input.clientAddress, scope: 'session' })
    const invitationContext = input.invitationToken ? await this.invitationFlow(input.invitationToken,input.accessToken) : undefined
    if (invitationContext && invitationContext.flow.slug !== input.slug) throw new NotFoundError('This invitation belongs to another flow.')
    if (invitationContext?.invitation.responseStatus === 'completed') throw new ValidationError('This invitation has already completed its response.')
    const { flow, revision, steps, choices, rules } = invitationContext ?? await this.currentPublicRevision(input.slug)
    if (input.identityLink) {
      if (invitationContext) throw new ValidationError('An invitation cannot replace its identity with a public identifying link.')
      await readIdentityLink(this.loadTimeSecret,input.identityLink,{workspaceId:flow.workspaceId,flowId:flow.id,revisionId:revision.id},formSettings(revision.formSettingsJson))
    }
    const collector = invitationContext?.collector ?? await this.collectors.requireOpen(flow.id, input.source, input.collectorKey)
      .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
    if (!invitationContext && (revision.targetCompletedResponses !== null || collector.responseLimit !== null)) await this.repository.requireFree({ id: flow.id, title: revision.title, slug: flow.slug }, collector.id)
    const grant=await this.access.require(formSettings(revision.formSettingsJson),revision.id,revision.title,flow.slug,input.accessToken)
    let presentation:PresentationOrder
    try { presentation=presentationOrder({steps:publicSteps(steps),choices:publicChoices(steps,choices)},input.presentation) } catch(error) { throw new ValidationError((error as Error).message) }
    const firstStep = steps[0]
    if (!firstStep) throw new ValidationError('This published flow has no first screen.')
    const now = new Date()
    const token = await identitySessionToken(crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''),input.identityLink)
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
      if (latest?.flow.status !== 'open' || latest.revision?.admissionClosedAt || (latest.revision?.deadlineAt && Date.parse(latest.revision.deadlineAt) <= Date.now()) || await this.repository.placesGone(flow.id)) throw new FlowClosedError({ title: latest?.revision?.title ?? revision.title, slug: flow.slug })
      await this.collectors.requireByIdOpen(flow.workspaceId, flow.id, collector.id, session.source)
        .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
      throw new ValidationError('This form changed before you began. Please start again using the current version.')
    }
    await this.access.bindSession(session.id,grant)
    return { sessionId: session.id, sessionToken: token, loadTime: await issueLoadTime(this.loadTimeSecret, revision.id), revisionId: revision.id, flowId: flow.id, flow: presentFlow({ ...(invitationContext ? {prefillProof:invitationContext.publicFlow.prefillProof,prefilledAnswers:invitationContext.publicFlow.prefilledAnswers} : {}), formSettings: formSettings(revision.formSettingsJson), reviewBeforeSubmit: revisionReviewEnabled(revision.policySnapshotJson), branchSelection: revisionBranchSelection(revision.policySnapshotJson), flow: { id: flow.id, slug: flow.slug, title: revision.title }, revision: { id: revision.id, number: revision.number, publishedAt: revision.publishedAt, deadlineAt: revision.deadlineAt, targetCompletedResponses: revision.targetCompletedResponses }, steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules) },presentation) }
  }

  async advancePublicSession(input: { slug: string; sessionId: string; sessionToken: string; stepId: string }) {
    const tokenHash = await this.hash(input.sessionToken)
    const advanced = await this.repository.advanceSession({ slug: input.slug, sessionId: input.sessionId, sessionTokenHash: tokenHash, stepStableId: input.stepId, now: new Date().toISOString() })
    if (!advanced) {
      const context = await this.repository.findSubmissionContext(input.sessionId, tokenHash)
      if (!context || context.session.completedAt || context.session.expiresAt <= new Date().toISOString()) throw new SessionUnavailableError()
      throw new ValidationError('This screen is not part of your response session.')
    }
  }

  async currentTestRevision(workspaceId: string, flowId: string) {
    const flow = await this.flowRepository.findWorkspaceFlow(flowId, workspaceId)
    if (!flow || flow.status === 'archived') throw new NotFoundError('This form is unavailable for test responses.')
    const revision = await this.flowRepository.findCurrentPublishedRevision(flow.id)
    if (!revision) throw new NotFoundError('Publish this form before recording a test response.')
    return { flow, revision }
  }

  private async testResponseGraph(workspaceId: string, flowId: string, revisionId: string) {
    const { flow, revision } = await this.currentTestRevision(workspaceId, flowId)
    if (revision.id !== revisionId) throw new ConflictError('This form was republished. Choose its current published revision.')
    const { steps, choices, rules } = await this.flowRepository.getRevisionGraph(revision.id)
    return { flow, revision, steps, choices, rules, settings: formSettings(revision.formSettingsJson), branchSelection: revisionBranchSelection(revision.policySnapshotJson) }
  }

  async readTestResponseForm(workspaceId: string, flowId: string, revisionId: string) {
    const { flow, revision, steps, choices, rules, settings, branchSelection } = await this.testResponseGraph(workspaceId, flowId, revisionId)
    return {
      flow: { id: flow.id, slug: flow.slug, title: revision.title },
      revision: { id: revision.id, number: revision.number, publishedAt: revision.publishedAt, deadlineAt: revision.deadlineAt, targetCompletedResponses: revision.targetCompletedResponses },
      steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules),
      formSettings: settings, branchSelection,
    }
  }

  async recordTestResponse(input: TestResponseActor & { workspaceId: string; flowId: string; revisionId: string; answers: AnswerInput[] }) {
    const { flow, revision, steps, choices, rules, settings, branchSelection } = await this.testResponseGraph(input.workspaceId, input.flowId, input.revisionId)
    const { accepted, completionStepId } = validatePathAnswers(steps, choices, rules, input.answers, branchSelection, {}, settings)
    const context: ResponseContext = { hidden: {}, discarded: 0, identityMode: 'anonymous' }
    if (settings.calculations?.length) context.calculations = evaluateCalculations(settings.calculations, Object.fromEntries(accepted.map(answer => [answer.stepId, answer.value])), context.hidden)
    const id = ulid()
    const now = new Date().toISOString()
    const created = await this.repository.createCompletedResponse({
      response: {
        id, workspaceId: flow.workspaceId, flowId: flow.id, revisionId: revision.id,
        sessionId: id, sessionTokenHash: '', idempotencyKey: id, state: 'released',
        contextJson: JSON.stringify(context), completionMilliseconds: 0, completedAt: now, createdAt: now, updatedAt: now,
      },
      answers: completedAnswers(id, steps, accepted, now),
      test: { operatorId: input.operatorId, agent: input.agent },
    })
    if (!created) throw new ConflictError('The published revision changed before the test response was recorded. Reload Results.')
    return { responseId: id, revisionId: revision.id, completionStepId, test: true as const }
  }

  async submitPublicResponse(input: IdentityInput & { slug: string; sessionId: string; sessionToken: string; idempotencyKey: string; replaceCheckout?: string; openCheckout?: string; answers: AnswerInput[]; prefillProof?:string; hidden?:Record<string,unknown>; honeypot?: string; loadTime?: string; clientAddress?: string; invitationToken?: string }) {
    await this.enforcePublicRequestRateLimit({ clientAddress: input.clientAddress, scope: 'submission' })
    if (!input.sessionToken) throw new SessionUnavailableError()
    const tokenHash = await this.hash(input.sessionToken)
    const openerOf = (flowId: string) => this.opener(flowId, input.clientAddress)
    // The session bearer and the original command must both match on every retry.
    const settle = async (response: NonNullable<Awaited<ReturnType<ResponseRepository['findResponseBySession']>>>) => this.payments.settle(response, { ...input, opener: await openerOf(response.flowId) })
    const receipt = async () => {
      const retained = await this.repository.findResponseBySessionToken(input.sessionId, tokenHash)
      if (!retained) return undefined
      const retainedFlow = await this.flowRepository.findFlow(retained.flowId)
      if (!retainedFlow || retainedFlow.slug !== input.slug) throw new NotFoundError('This response does not belong to the requested flow.')
      if (retained.idempotencyKey === input.idempotencyKey) return settle(retained)
      if (await this.payments.payments.forResponse(retained.id)) throw uncertainCheckout()
      throw new ValidationError('This response session has already been completed.')
    }
    const retained = await receipt()
    if (retained) return retained
    const context = await this.repository.findSubmissionContext(input.sessionId, tokenHash)
    if (!context || context.session.expiresAt <= new Date().toISOString()) {
      const concurrent = await receipt()
      if (concurrent) return concurrent
      if (input.replaceCheckout) throw uncertainCheckout()
      throw new SessionUnavailableError()
    }
    const { session, revision, flow } = context
    if (flow.slug !== input.slug) throw new NotFoundError('This flow is not available for responses.')
    const invitation = session.source === 'invitation' && input.invitationToken ? await this.repository.findInvitation(input.invitationToken) : undefined
    if (session.source === 'invitation' && (!invitation || invitation.revisionId !== revision.id)) throw new SessionUnavailableError()
    const existing = await this.repository.findResponseBySessionToken(session.id, tokenHash)
    if (existing) {
      if (existing.idempotencyKey === input.idempotencyKey) return settle(existing)
      if (await this.payments.payments.forResponse(existing.id)) throw uncertainCheckout()
      throw new ValidationError('This response session has already been completed.')
    }
    // RESP-008 on a payment form: an invitation admits one paid response, so its unpaid response is replaced, not duplicated.
    const invited = invitation && await this.repository.findResponseByParticipant(invitation.id)
    if (invited && input.invitationToken && await this.payments.payments.forResponse(invited.id)) {
      return this.payments.settle(invited, { ...input, opener: await openerOf(flow.id) }, { sessionId: session.id, sessionTokenHash: tokenHash, invitationToken: input.invitationToken })
    }
    if (input.replaceCheckout) throw uncertainCheckout()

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
    const hiddenContext = await this.resolveIdentityContext(context,input)
    const accessIdentity=await this.access.sessionIdentity(session.id,settings)
    if(accessIdentity?.email){hiddenContext.verifiedEmail=accessIdentity.email;hiddenContext.identityMode='identified'}
    if(accessIdentity?.subject){hiddenContext.verifiedSubject=accessIdentity.subject;hiddenContext.identityMode='identified'}
    if(invitation) hiddenContext.identityMode='identified'
    const { accepted: acceptedAnswers, completionStepId, reachedStepIds, paymentStepId } = validatePathAnswers(steps, choices, rules, input.answers, revisionBranchSelection(revision.policySnapshotJson),hiddenAnswers(hiddenContext),settings)
    if(invitation) {
      const prefills = settings.prefill?.length ? await readPrefillProof(this.loadTimeSecret,input.prefillProof ?? '',invitation.id,revision.id) : {}
      const onPath = Object.fromEntries(Object.entries(prefills).filter(([id])=>reachedStepIds.includes(id)))
      const markers = prefillMarkers(onPath,acceptedAnswers)
      if(Object.keys(markers).length) hiddenContext.prefill = markers
    }
    if(settings.calculations?.length) hiddenContext.calculations=evaluateCalculations(settings.calculations ?? [],Object.fromEntries(acceptedAnswers.map(answer=>[answer.stepId,answer.value])),hiddenContext.hidden)
    const order=JSON.parse(session.presentationJson) as Partial<PresentationOrder>
    const presentedOrder=retainedPresentation({choices:order.choices ?? {},blocks:order.blocks ?? {}},reachedStepIds)
    if(Object.keys(presentedOrder.choices).length || Object.keys(presentedOrder.blocks).length) hiddenContext.presentedOrder=presentedOrder
    const now = new Date().toISOString()
    const consents = consentRecords(settings.marketing, steps.map(step => ({ id: step.stableId, questionType: step.questionType, questionSettings: step.questionSettingsJson ? JSON.parse(step.questionSettingsJson) : null })), acceptedAnswers, now)
    if (consents.length) hiddenContext.consents = consents
    const responseId = ulid()
    const payment = paymentStepId ? await this.payments.attempt(responseId, 1, steps, choices, { paymentStepId, completionStepId, accepted: acceptedAnswers }, hiddenContext.calculations ?? {}) : undefined
    // A second tab of the same browser names the checkout that is still open there. It ends first, so one person holds one place.
    if (payment && input.openCheckout) await this.payments.endOwn(flow.id, input.openCheckout)
    const opener = payment ? await openerOf(flow.id) : undefined
    const elapsed = Math.max(0, Date.now() - loadedAt)
    const quarantineReason = input.honeypot?.trim() ? 'honeypot' : elapsed < minimumFillMilliseconds ? 'minimum-fill-time' : settings.responseQuality?.straightLining && hasStraightLinedMatrix(publicSteps(steps), publicChoices(steps, choices), acceptedAnswers) ? 'matrix-straight-lining' : null
    const state = quarantineReason ? 'quarantined' as const : 'released' as const
    const created = await this.repository.createCompletedResponse({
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
      answers: completedAnswers(responseId, steps, acceptedAnswers, now),
      sessionTokenHash: tokenHash,
      completedAt: now,
      completionMilliseconds: elapsed,
      reachedStepIds,
      completionStepId,
      payment,
      opener,
    })
    if (!created) {
      const concurrent = await this.repository.findResponseBySessionToken(session.id, tokenHash)
      if (concurrent?.idempotencyKey === input.idempotencyKey) return settle(concurrent)
      if (payment && (concurrent || (invitation && await this.repository.findResponseByParticipant(invitation.id)))) throw uncertainCheckout()
      const [latestFlow, latestRevision] = await Promise.all([this.flowRepository.findFlow(flow.id), this.flowRepository.findRevisionById(revision.id)])
      const expired = latestRevision?.deadlineAt && Date.parse(latestRevision.deadlineAt) <= Date.now()
      if (expired) await this.flowRepository.closeExpiredRevision(revision.id, new Date().toISOString())
      if (!latestFlow || !['open', 'closed'].includes(latestFlow.status) || latestRevision?.admissionClosedAt || expired || await this.repository.placesGone(flow.id)) throw new FlowClosedError(closedFlowFor(revision, flow.slug))
      const remaining = await this.repository.findSubmissionContext(session.id, tokenHash)
      if (!remaining || remaining.session.expiresAt <= new Date().toISOString()) throw new SessionUnavailableError()
      await this.collectors.requireSessionOpen(flow.id, session.id, session.source)
        .then(collector => this.repository.requireFree({ id: flow.id, title: revision.title, slug: flow.slug }, collector.id))
        .catch(error => collectorFlowFailure(error, { title: revision.title, slug: flow.slug }))
      if (opener && await this.repository.heldLongEnough(flow.id, opener)) throw new RateLimitError(leftUnpaid)
      throw new ValidationError('This response session has already completed or cannot accept this submission.')
    }
    // PAY-001: the response is committed with payment pending; the respondent now pays on Stripe Checkout.
    if (payment) return this.payments.checkoutReceipt({ id: responseId, state }, flow.slug, false, payment.attempt)
    const redirectUrl = completionRedirect({steps:publicSteps(steps),choices:publicChoices(steps,choices),branchRules:publicRules(rules),formSettings:settings,hiddenContext},completionStepId,Object.fromEntries(acceptedAnswers.map(answer=>[answer.stepId,answer.value])))
    return { responseId, idempotent: false, disposition: state, completionStepId, redirectUrl: state === 'released' ? redirectUrl : null }
  }

  async releaseQuarantinedResponse(input: { workspaceId: string; responseId: string; operatorId: string }) {
    const released = await this.repository.releaseQuarantinedResponse({ ...input, now: new Date().toISOString() })
    if (!released) throw new NotFoundError('The requested quarantined response does not exist.')
    await this.payments.payments.endOvertaken({ responseId: input.responseId })
  }

  async deleteQuarantinedResponse(input: { workspaceId: string; responseId: string; operatorId: string }) {
    const deleted = await this.payments.payments.endErased(input.workspaceId, { responseIds: [input.responseId] },
      () => this.repository.deleteQuarantinedResponse({ ...input, now: new Date().toISOString() }))
    if (!deleted) throw new NotFoundError('The requested quarantined response does not exist.')
  }

  async eraseReleasedResponse(input: { workspaceId: string; responseId: string; operatorId: string; sessionId?: string }) {
    const erased = await this.payments.payments.endErased(input.workspaceId, { responseIds: [input.responseId] },
      () => this.repository.eraseReleasedResponse({ ...input, now: new Date().toISOString() }))
    if (!erased) throw new NotFoundError('The requested released response does not exist.')
  }

  async listQuarantinedResponses(input: { workspaceId: string; revisionId: string }) {
    return this.repository.listQuarantined(input.workspaceId, input.revisionId)
  }

  private async currentPublicRevision(slug: string) {
    const resolved = await this.flowRepository.getCurrentPublicSnapshot(slug)
    const flow = resolved?.flow
    if (!flow || flow.status === 'draft' || flow.status === 'archived') throw new NotFoundError('This flow is not available for responses.')
    const revision = resolved?.revision
    if (!revision) throw new NotFoundError('This flow has no published revision.')
    const expired = revision.deadlineAt && Date.parse(revision.deadlineAt) <= Date.now()
    if (expired) await this.flowRepository.closeExpiredRevision(revision.id, new Date().toISOString())
    if (resolved.placesGone && flow.status === 'open') await this.flowRepository.closeFull(flow.id, new Date().toISOString())
    if (flow.status !== 'open' || revision.admissionClosedAt || expired || resolved.placesGone) throw new FlowClosedError(closedFlowFor(resolved.placesGone ? { ...revision, admissionCloseReason: revision.admissionCloseReason ?? 'target' } : revision, flow.slug))
    return { flow, revision, steps: resolved.steps, choices: resolved.choices, rules: resolved.rules }
  }

  /** Who opens a checkout, as far as PAY-001 bounds unpaid ones: the network address on this form, an IPv6 one by its /64.
   * Without an address there is nothing to bound. */
  private async opener(flowId: string, address: string | undefined) {
    if (!address) return undefined
    const [head, tail] = address.toLowerCase().split('::'), groups = head.split(':').filter(Boolean)
    const network = address.includes(':') ? [...groups, ...Array(tail === undefined ? 0 : 8).fill('0')].slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':') : address
    return this.hash(`checkout-opener:${flowId}:${network}`)
  }

  private async hash(value: string) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return Array.from(new Uint8Array(bytes), (part) => part.toString(16).padStart(2, '0')).join('')
  }
}

function completedAnswers(responseId: string, steps: StoredStep[], answers: AnswerInput[], now: string) {
  return answers.map(answer => ({
    id: ulid(), responseId, stepId: answer.stepId,
    valueJson: JSON.stringify(storedAnswerValue(steps.find(step => step.stableId === answer.stepId)!, answer.value)),
    createdAt: now, updatedAt: now,
  }))
}
