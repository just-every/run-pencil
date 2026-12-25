import { issueIdentityLink, readIdentityLink } from './identity-link'
import { answerAlertPublicationIssues, remapAnswerAlerts } from '../../shared/answerAlerts'
import type { LedgerFilter } from '../reporting'
import type { NativeAgentAttribution } from '../audit'
import type { NotificationMode } from '../notifications/server'
import { closedFlowFor } from '../../shared/closedFlow'
import { marketingPublicationIssues } from '../../shared/marketingConsent'
import { respondentTextPublicationIssues } from '../../shared/respondentText'
import { confirmationPublicationIssues, remapConfirmationSettings } from '../../shared/confirmationSettings'
import { prefillPublicationIssues } from '../../shared/knownDataPrefill'
import type { RestrictedAccess } from '../restricted-access'
import { linkPreviewPublicationIssues, resolveLinkPreview, type LinkPreviewDefaults, type LinkPreviewAssetStore } from '../../shared/linkPreview'
import { formAnswerContext } from '../../shared/calculationContext'
import { remapCalculations } from '../../shared/calculationRemap'
import { formSettings, hiddenSettingsIssue, hiddenPublicationIssues, normalizeHidden, hiddenAnswers, type FormSettings } from '../../shared/hiddenFields'
import { screenChanges } from './screen-authoring'
import type { ScreenLayout } from '../../shared/screenLayout'
import { visibilityCondition } from '../../shared/screenLayout'
import { evaluateCondition } from '../../shared/conditions'
import { remapLayoutSettings } from '../../shared/screenLayout'
import { isUnanswered, newAnswerIssue } from '../../shared/answers'
import { remapCondition, type Condition } from '../../shared/conditions'
import { choiceLimit, structureLimitIssue } from '../../shared/formLimits'
import { remapAnswerRecall } from '../../shared/answerRecall'
import { remapChoiceSettings } from '../../shared/otherChoices'
import type { QuestionType } from '../../shared/questionKinds'
import { typeSettingsValid } from '../../shared/questionTypes'
import { questionVideoIssues } from '../../shared/questionVideo'
import { paymentSettings, paymentStepSettingsIssue } from '../../shared/payments'
import { templateStructure, type FlowTemplateId } from './templates'
import { structureContent } from './unpublished'
import { defaultFlowPolicies, evaluateFlowPolicies, revisionReviewEnabled, revisionBranchSelection, type FlowPolicies } from '../../shared/flowPolicies'
import { presentFlow } from '../../shared/presentationOrder'
import { publicSteps, publicChoices, publicRules } from './serialization'
import { ulid } from 'ulid'
import { FlowClosedError, NotFoundError, ValidationError } from '../../shared/errors'
import type { ResponseRepository } from '../responses'
import { sharedPlaces } from '../payments/admission'
import { resolveNextStep, validateRevisionGraph, type BranchPredicateKind } from './graph'
import type { FlowRepository, StoredBranchRule, StoredChoice, StoredStep } from './repository'


type StepKind = 'welcome' | 'question' | 'payment' | 'completion'
type DraftStepInput = {
  kind: StepKind
  questionType: QuestionType | null
  prompt: string
  helperText?: string | null
  required?: boolean
  nextStepId?: string | null
  questionSettings?: Record<string, unknown> | null
  choices?: Array<{ value: string; label: string }>
}
type BranchInput = {
  id?: string
  sourceStepId: string
  predicateKind: BranchPredicateKind
  expectedValue: unknown
  condition?: Condition | null
  destinationStepId: string
  position: number
}

function draftConflict(latestVersion: number) {
  return { kind: 'conflict' as const, latestVersion }
}

export const publicationRefusal = 'This draft cannot be published until every listed issue is resolved.'
/** A limit is all places of the form, so one below the places taken was most likely meant as the places left. */
export function placesIssue(limits: { targetCompletedResponses: number | null; counted: number } | null | undefined, places: unknown) {
  return typeof places === 'number' && limits && places < limits.counted && places !== limits.targetCompletedResponses
    ? 'More places than that are already taken. Set all places of the form together, not the places left: every publication shares one count.' : undefined
}

export class FlowService {
  constructor(
    private readonly repository: FlowRepository,
    private readonly responseRepository: ResponseRepository,
    private readonly policyConfiguration: FlowPolicies = defaultFlowPolicies,
    private readonly access?:RestrictedAccess,
    private readonly previewDefaults?: (workspaceId: string) => Promise<LinkPreviewDefaults>,
    private readonly previewAssets?: LinkPreviewAssetStore,
    private readonly endOpenCheckouts?: (flowId: string) => Promise<void>,
  ) {}

  /** One invocation gets its own native repository context; UI calls retain their own actor. */
  asAgent(actor: NativeAgentAttribution) {
    return new FlowService(this.repository.asAgent(actor), this.responseRepository, this.policyConfiguration, this.access, this.previewDefaults, this.previewAssets, this.endOpenCheckouts)
  }

  async ensureSampleFlow(input: {
    workspaceId: string
    flow: { id: string; slug: string; title: string; status: 'draft' | 'open' | 'closed' | 'archived'; draftVersion: number; lastActivityAt: string; createdAt: string; updatedAt: string }
    revisions: Array<{ id: string; number: number; state: 'draft' | 'published'; title: string; publishedAt: string | null; createdAt: string; updatedAt: string }>
    steps: Array<{ id: string; revisionId: string; position: number; kind: StepKind; questionType: QuestionType | null; prompt: string; helperText: string | null; required: boolean; createdAt: string; updatedAt: string }>
    choices: Array<{ id: string; stepId: string; value: string; label: string; position: number; createdAt: string; updatedAt: string }>
  }) {
    await this.repository.ensureFlow({ ...input.flow, workspaceId: input.workspaceId })
    for (const revision of input.revisions) {
      await this.repository.ensureRevision({
        ...revision,
        flowId: input.flow.id,
        isCurrent: revision.state === 'published',
        admissionClosedAt: null,
        admissionCloseReason: null,
        deadlineAt: null,
        deadlineTimeZone: null,
        targetCompletedResponses: null,
        policySnapshotJson: revision.state === 'published' ? JSON.stringify(evaluateFlowPolicies(this.policyConfiguration)) : null,
      })
    }
    const publishedSteps = input.steps.filter((step) => input.revisions.find((revision) => revision.id === step.revisionId)?.state === 'published')
    const stableByDraftPosition = new Map(publishedSteps.map((step) => [step.position, step.id]))
    for (const step of input.steps) {
      const stableId = input.revisions.find((revision) => revision.id === step.revisionId)?.state === 'draft'
        ? stableByDraftPosition.get(step.position) ?? step.id
        : step.id
      const later = input.steps.find((candidate) => candidate.revisionId === step.revisionId && candidate.position === step.position + 1)
      const laterStableId = later
        ? (input.revisions.find((revision) => revision.id === later.revisionId)?.state === 'draft' ? stableByDraftPosition.get(later.position) ?? later.id : later.id)
        : null
      await this.repository.ensureStep({ ...step, stableId, nextStepStableId: step.kind === 'completion' ? null : laterStableId, questionSettingsJson: null })
    }
    const draftChoices = input.choices.filter((choice) => input.revisions.find((revision) => revision.id === input.steps.find((step) => step.id === choice.stepId)?.revisionId)?.state === 'draft')
    const publishedChoices = input.choices.filter((choice) => !draftChoices.includes(choice))
    for (const choice of input.choices) {
      const isDraft = draftChoices.includes(choice)
      const equivalent = isDraft ? publishedChoices.find((published) => published.value === choice.value && input.steps.find((step) => step.id === published.stepId)?.position === input.steps.find((step) => step.id === choice.stepId)?.position) : undefined
      await this.repository.ensureChoice({ ...choice, stableId: equivalent?.id ?? choice.id })
    }
  }

  async listDashboard(workspaceId: string, status?: 'draft' | 'open' | 'closed' | 'archived') {
    const dashboardFlows = await this.repository.listDashboardFlows(workspaceId, status)
    return Promise.all(dashboardFlows.map(async ({ flow: listed, publishedId }) => {
      const snapshot = publishedId ? await this.requireDraftSnapshot(workspaceId, listed.id) : null
      const flow = snapshot ? snapshot.flow : listed
      const publishedRevision = snapshot?.published
      const result = await this.responseRepository.getDashboardCounts(workspaceId, listed.id, publishedRevision?.id ?? null)
      return {
        id: flow.id,
        slug: flow.slug,
        title: flow.title,
        status: flow.status,
        draftVersion: flow.draftVersion,
        ...await this.publicationState(snapshot),
        lastActivityAt: flow.lastActivityAt,
        analysis: await this.repository.latestAnalysis(workspaceId, flow.id),
        completedResponses: result?.completedResponses ?? 0,
        unpaidResponses: result?.unpaidResponses ?? 0,
        totalCompletedResponses: result?.totalCompletedResponses ?? 0,
        totalUnpaidResponses: result?.totalUnpaidResponses ?? 0,
        heldResponses: result?.heldResponses ?? 0,
        closedAtLimit: flow.status === 'closed' && publishedRevision?.admissionCloseReason === 'target',
        // Whoever published it already shut or full closed it.
        closedItselfAt: flow.status === 'closed' && (publishedRevision?.admissionCloseReason === 'target' || publishedRevision?.admissionCloseReason === 'deadline')
          && Date.parse(publishedRevision.admissionClosedAt!) > Date.parse(publishedRevision.publishedAt!) ? publishedRevision.admissionClosedAt : null,
        // Closing writes both rows at one instant. Whatever a person changes later moves only the form's.
        changedSinceClosing: flow.status === 'closed' && !!publishedRevision && flow.lastActivityAt > publishedRevision.updatedAt,
        starts: result?.starts ?? 0,
        audience: publishedRevision ? await this.responseRepository.audience(publishedRevision.id) : { launchedParticipants: 0, eligibleParticipants: 0, completedParticipants: 0 },
      }
    }))
  }

  async createDraftFlow(input: { workspaceId: string; title: string; slug: string; template?: FlowTemplateId }) {
    const title = input.title.trim()
    const slug = input.slug.trim().toLowerCase()
    if (!title || title.length > 200) throw new ValidationError('A flow title must be between 1 and 200 characters.')
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new ValidationError('A flow link must use lowercase letters, numbers, and single hyphens.')
    const now = new Date().toISOString()
    const flowId = ulid()
    const revisionId = ulid()
    const created = await this.repository.createStructure({
      flow: { id: flowId, workspaceId: input.workspaceId, title, slug, status: 'draft', draftVersion: 0, lastActivityAt: now, createdAt: now, updatedAt: now },
      revision: { id: revisionId, flowId, number: 1, state: 'draft', title, publishedAt: null, isCurrent: false, admissionClosedAt: null, admissionCloseReason: null, deadlineAt: null, deadlineTimeZone: null, targetCompletedResponses: null, policySnapshotJson: null, createdAt: now, updatedAt: now },
      ...(input.template ? templateStructure(input.template, revisionId, now) : {}),
    })
    if (!created) throw new ValidationError('That flow link is already in use.')
    return { id: flowId, slug, title }
  }

  async duplicateFlow(input: { operatorId?: string; workspaceId: string; flowId: string; title: string; slug: string }) {
    const sourceFlow = await this.requireWorkspaceFlow(input.workspaceId, input.flowId)
    const title = input.title.trim()
    const slug = input.slug.trim().toLowerCase()
    if (!title || title.length > 200) throw new ValidationError('A flow title must be between 1 and 200 characters.')
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new ValidationError('A flow link must use lowercase letters, numbers, and single hyphens.')
    if (await this.repository.findFlowBySlug(slug)) throw new ValidationError('That flow link is already in use.')
    const sourceRevision = await this.repository.findRevision(sourceFlow.id, 'draft') ?? await this.repository.findCurrentPublishedRevision(sourceFlow.id)
    if (!sourceRevision) throw new NotFoundError('The source flow has no structure to duplicate.')
    const sourceSteps = await this.repository.getSteps(sourceRevision.id)
    const sourceChoices = await this.repository.getChoices(sourceSteps.map((step) => step.id))
    const sourceRules = await this.repository.getBranchRules(sourceRevision.id)
    const now = new Date().toISOString()
    const flowId = ulid()
    const revisionId = ulid()
    let copiedSettings = formSettings(sourceRevision.formSettingsJson)
    if (copiedSettings.linkPreview?.image) {
      if (!this.previewAssets) throw new ValidationError('Share image storage is not configured.')
      copiedSettings = await this.previewAssets.copyOwned(input.workspaceId, sourceFlow.id, flowId, copiedSettings)
    }
    const variableIds = new Map((copiedSettings.calculations ?? []).map(value=>[value.id,ulid()]))
    const fieldIds = new Map(copiedSettings.hiddenFields.map(field => [field.id,ulid()]))
    const stableIdByOldStableId = new Map([...sourceSteps.map((step) => [step.stableId, ulid()] as [string,string]), ...[...fieldIds].map(([old,id]) => [`hidden:${old}`,`hidden:${id}`] as [string,string]), ...[...variableIds].map(([old,id])=>[`variable:${old}`,`variable:${id}`] as [string,string])])
    if(copiedSettings.confirmation)copiedSettings.confirmation=remapConfirmationSettings(copiedSettings.confirmation,stableIdByOldStableId)
    if (copiedSettings.prefill) copiedSettings.prefill = copiedSettings.prefill.map(mapping=>({...mapping,stepId:stableIdByOldStableId.get(mapping.stepId) ?? mapping.stepId}))
    copiedSettings.hiddenFields = copiedSettings.hiddenFields.map(field => ({...field,id:fieldIds.get(field.id)!}))
    const rowIdByOldRowId = new Map(sourceSteps.map((step) => [step.id, ulid()]))
    const choiceStableIdByOldStableId = new Map(sourceChoices.map((choice) => [choice.stableId, ulid()]))
    copiedSettings.answerAlerts=remapAnswerAlerts(copiedSettings.answerAlerts,stableIdByOldStableId,choiceStableIdByOldStableId)
    copiedSettings.calculations=remapCalculations(copiedSettings.calculations ?? [],stableIdByOldStableId,fieldIds,variableIds,choiceStableIdByOldStableId)
    const created = await this.repository.createStructure({
      flow: { id: flowId, workspaceId: input.workspaceId, title, slug, status: 'draft', draftVersion: 0, lastActivityAt: now, createdAt: now, updatedAt: now },
      revision: { formSettingsJson: JSON.stringify(copiedSettings), id: revisionId, flowId, number: 1, state: 'draft', title, publishedAt: null, isCurrent: false, admissionClosedAt: null, admissionCloseReason: null, deadlineAt: null, deadlineTimeZone: null, targetCompletedResponses: null, policySnapshotJson: null, createdAt: now, updatedAt: now },
      steps: sourceSteps.map((step) => ({ ...step, id: rowIdByOldRowId.get(step.id)!, revisionId, stableId: stableIdByOldStableId.get(step.stableId)!, prompt: remapAnswerRecall(step.prompt, stableIdByOldStableId), helperText: step.helperText === null ? null : remapAnswerRecall(step.helperText, stableIdByOldStableId), questionSettingsJson: remapLayoutSettings(remapChoiceSettings(step.questionSettingsJson, choiceStableIdByOldStableId), stableIdByOldStableId, choiceStableIdByOldStableId), nextStepStableId: step.nextStepStableId ? stableIdByOldStableId.get(step.nextStepStableId) ?? null : null, createdAt: now, updatedAt: now })),
      choices: sourceChoices.map((choice) => ({ ...choice, id: ulid(), stepId: rowIdByOldRowId.get(choice.stepId)!, stableId: choiceStableIdByOldStableId.get(choice.stableId)!, label: remapAnswerRecall(choice.label, stableIdByOldStableId), createdAt: now, updatedAt: now })),
      rules: sourceRules.map((rule) => {
        const expected = JSON.parse(rule.expectedValueJson) as unknown
        const remappedExpected = typeof expected === 'string' ? choiceStableIdByOldStableId.get(expected) ?? expected
          : Array.isArray(expected) ? expected.map((value) => typeof value === 'string' ? choiceStableIdByOldStableId.get(value) ?? value : value)
          : expected && typeof expected === 'object' && 'choiceId' in expected ? { ...expected, choiceId: choiceStableIdByOldStableId.get(String(expected.choiceId)) ?? expected.choiceId } : expected
        return { ...rule, id: ulid(), revisionId, sourceStepStableId: stableIdByOldStableId.get(rule.sourceStepStableId)!, destinationStepStableId: stableIdByOldStableId.get(rule.destinationStepStableId)!, expectedValueJson: JSON.stringify(remappedExpected), conditionJson: rule.conditionJson ? JSON.stringify(remapCondition(JSON.parse(rule.conditionJson), stableIdByOldStableId, choiceStableIdByOldStableId)) : null, createdAt: now, updatedAt: now }
      }),
    })
    if (!created) throw new ValidationError('That flow link is already in use.')
    return { id: flowId, title, slug }
  }

  async getFlowWorkspaceId(slug: string) {
    return (await this.repository.findFlowBySlug(slug))?.workspaceId
  }

  /** The workspace whose brand a public form shows, and the form's own brand from its current published revision (BRAND-001). */
  async getPublicBrandSource(slug: string) {
    const flow = await this.repository.findFlowBySlug(slug)
    if (!flow) return undefined
    const revision = flow.status === 'open' || flow.status === 'closed' ? await this.repository.findCurrentPublishedRevision(flow.id) : undefined
    return { workspaceId: flow.workspaceId, brand: revision ? formSettings(revision.formSettingsJson).brand : undefined }
  }

  private async requireDraftSnapshot(workspaceId: string, flowId: string) {
    const { flow, published, revision, steps, choices, rules } = await this.repository.getWorkspaceDraftSnapshot(workspaceId, flowId)
    if (!flow) throw new NotFoundError('The requested flow does not exist in this workspace.')
    if (!revision) throw new NotFoundError('The requested flow has no editable draft.')
    return { flow, published, revision, steps, choices, rules }
  }

  private builderDraft({ flow, revision, steps, choices, rules }: Awaited<ReturnType<FlowService['requireDraftSnapshot']>>) {
    const generatedStepIds = new Set<string>(revision.policySnapshotJson ? JSON.parse(revision.policySnapshotJson).studio?.generatedStepIds ?? [] : [])
    return { formSettings: formSettings(revision.formSettingsJson), branchSelection: evaluateFlowPolicies(this.policyConfiguration)['flow.branch-selection.v1'], flow, revision: this.publicRevision(revision), steps: publicSteps(steps).map(step => ({ ...step, generated: generatedStepIds.has(step.id) })), choices: publicChoices(steps, choices), branchRules: publicRules(rules) }
  }

  private async publicationState(draft: Awaited<ReturnType<FlowService['requireDraftSnapshot']>> | null) {
    if (!draft?.published) return { currentPublishedRevisionId: null, currentLimits: null, currentPrice: null, earlierTookPayment: false, hasUnpublishedChanges: false }
    const { flow, published } = draft
    const [steps, rules] = await Promise.all([
      this.repository.getSteps(published.id),
      this.repository.getBranchRules(published.id),
    ])
    const choices = await this.repository.getChoices(steps.map(step => step.id))
    const payment = publicSteps(steps).find(step => step.kind === 'payment'), charge = payment && paymentSettings(payment)
    return {
      // Private import history also has a current revision in storage.
      currentPublishedRevisionId: flow.status === 'open' || flow.status === 'closed' ? published.id : null,
      currentLimits: await this.currentLimits(draft),
      currentPrice: charge ? { minimumCents: charge.minimum, maximumCents: charge.maximum } : null,
      earlierTookPayment: await this.repository.earlierTookPayment(flow.id, published.id),
      hasUnpublishedChanges: draft.revision.formSettingsJson !== published.formSettingsJson || structureContent(draft.steps, draft.choices, draft.rules) !== structureContent(steps, choices, rules),
    }
  }

  /** All places of the form, the ones taken and the ones held for people who are paying, on every publication together, with the deadline of the current one. */
  private async currentLimits({ flow, published }: Pick<Awaited<ReturnType<FlowService['requireDraftSnapshot']>>, 'flow' | 'published'>) {
    if (!published || (flow.status !== 'open' && flow.status !== 'closed')) return null
    const { total, taken, held, unconfirmed } = await this.responseRepository.places(flow.id)
    return { targetCompletedResponses: total, deadlineAt: published.deadlineAt, counted: taken, held, unconfirmed }
  }

  async getBuilderDraft(workspaceId: string, flowId: string) {
    const snapshot = await this.requireDraftSnapshot(workspaceId, flowId)
    const draft = this.builderDraft(snapshot)
    return { ...draft, flow: { ...draft.flow, ...await this.publicationState(snapshot) } }
  }

  async updateFormSettings(input: {operatorId?:string;workspaceId:string;flowId:string;expectedVersion:number;settings:FormSettings}) {
    const {flow,revision} = await this.requireDraftSnapshot(input.workspaceId,input.flowId)
    if (flow.draftVersion !== input.expectedVersion) return draftConflict(flow.draftVersion)
    if (flow.status === 'archived') throw new ValidationError('Duplicate an archived flow before editing.')
    const issue = hiddenSettingsIssue(input.settings)
    if (issue) throw new ValidationError(issue)
    for(const rule of input.settings.answerAlerts??[]) {
      if(!await this.repository.validAlertRecipients(input.workspaceId,rule.recipientIds))throw new ValidationError(`${rule.name}: choose active operators in this workspace.`)
      if(!await this.repository.validAlertChatTargets(input.workspaceId,input.flowId,rule.chatPlatforms??[]))throw new ValidationError(`${rule.name}: choose connected chat targets for this form. Reconnect paused targets first.`)
    }
    if (input.settings.linkPreview?.image && !this.previewAssets) throw new ValidationError('Share image storage is not configured.')
    const settings = this.previewAssets ? await this.previewAssets.save(input.workspaceId, input.flowId, input.settings) : input.settings
    if (!await this.repository.updateFormSettings({...input,revisionId:revision.id,json:JSON.stringify(settings),now:new Date().toISOString()})) return draftConflict((await this.requireWorkspaceFlow(input.workspaceId,input.flowId)).draftVersion)
    return {kind:'updated' as const,draftVersion:input.expectedVersion+1}
  }

  async getFlowResults(workspaceId: string, flowId: string, revisionId?: string, filter: LedgerFilter = {}, allRevisions = false) {
    const flow = await this.requireWorkspaceFlow(workspaceId, flowId)
    const revision = revisionId ? await this.repository.findRevisionById(revisionId) : await this.repository.findCurrentPublishedRevision(flow.id)
    if (!revision || revision.flowId !== flow.id || revision.state !== 'published') throw new NotFoundError('This flow has no matching published revision.')
    const [summary, counts, heldOnOtherRevisions] = await Promise.all([
      this.responseRepository.getResults({workspaceId,flowId,filter:{...filter,revisionId:allRevisions ? undefined : revision.id}}),
      this.responseRepository.getDashboardCounts(workspaceId, flowId, revision.id),
      this.responseRepository.countHeldElsewhere(workspaceId, flowId, revision.id)])
    return { flow:{id:flow.id,title:flow.title,slug:flow.slug,status:flow.status}, revision:this.publicRevision(revision), allRevisions, ...summary, heldResponses: counts?.heldResponses ?? 0, heldOnOtherRevisions,
      responsesOnOtherRevisions: counts ? counts.totalCompletedResponses - counts.completedResponses : 0 }
  }

  async updateBuilderDraft(input: { operatorId?: string; workspaceId: string; flowId: string; stepId: string; prompt: string; required: boolean; expectedVersion: number; helperText?: string | null; nextStepId?: string | null; questionSettings?: Record<string, unknown> | null; questionType?: QuestionType | null; choices?: Array<{ id?: string; newId?: string; value: string; label: string }>; rules?: BranchInput[] }) {
    if (!input.prompt.trim() || input.prompt.length > 1000) throw new ValidationError('A step prompt must be between 1 and 1000 characters.')
    const snapshot = await this.requireDraftSnapshot(input.workspaceId, input.flowId)
    const draft = this.builderDraft(snapshot)
    if (input.expectedVersion !== draft.flow.draftVersion) return draftConflict(draft.flow.draftVersion)
    const selected = draft.steps.find((step) => step.id === input.stepId)
    if (!selected) throw new NotFoundError('The requested draft step does not exist.')
    if (selected.kind !== 'question' && (input.questionType !== undefined || input.choices !== undefined)) throw new ValidationError('Only questions can have a question type or choices.')
    const selectedQuestionType = input.questionType === undefined ? selected.questionType : input.questionType
    if (selected.kind === 'question' && !selectedQuestionType) throw new ValidationError('A question needs a question type.')
    if (draft.flow.status === 'archived') throw new ValidationError('An archived flow cannot be published or reopened. Duplicate it to create a separate draft.')
    const { steps: rawSteps, choices: rawChoices } = snapshot
    const selectedRawStep = rawSteps.find((step) => step.stableId === input.stepId)
    if (!selectedRawStep) throw new NotFoundError('The requested draft step does not exist.')
    const currentChoices = rawChoices.filter((choice) => choice.stepId === selectedRawStep.id)
    const videoIssues = questionVideoIssues(draft.steps.map(step => step.id === selected.id ? { ...step, questionSettings: input.questionSettings === undefined ? selected.questionSettings : input.questionSettings } : step))
    if (videoIssues.length) throw new ValidationError('Question video settings are invalid.', videoIssues)
    if (!typeSettingsValid(selectedQuestionType, input.questionSettings === undefined ? selected.questionSettings ?? {} : input.questionSettings ?? {})) throw new ValidationError('This question has invalid type-specific settings.')
    const paymentIssue = paymentStepSettingsIssue(selected.kind, input.questionSettings === undefined ? selected.questionSettings : input.questionSettings)
    if (paymentIssue) throw new ValidationError(paymentIssue)
    const structured = ['single_choice', 'multiple_choice', 'priority', 'dropdown', 'matrix'].includes(selectedQuestionType ?? '')
    if (input.choices !== undefined && !structured && input.choices.length > 0) throw new ValidationError('Only structured questions can have choices.')
    const requestedChoices = input.choices ?? currentChoices.map((choice) => ({ id: choice.stableId, value: choice.value, label: choice.label }))
    if (input.choices !== undefined && input.choices.some((choice) => !choice.value.trim() || !choice.label.trim())) throw new ValidationError('Every choice needs a value and label.')
    if (requestedChoices.length > choiceLimit(selectedQuestionType)) throw new ValidationError('This question exceeds its configured choice limit.')
    const choicesByStableId = new Map(currentChoices.map((choice) => [choice.stableId, choice]))
    const now = new Date().toISOString()
    const persistedChoices = structured ? requestedChoices.map((choice, position) => {
      const existing = choice.id ? choicesByStableId.get(choice.id) : undefined
      if (choice.id && !existing) throw new ValidationError('A choice edit must refer to a choice on this question.')
      if ('newId' in choice && choice.newId && rawChoices.some(existingChoice => existingChoice.stableId === choice.newId)) throw new ValidationError('A new choice must have a unique identifier.')
      return { id: existing?.id ?? ulid(), stableId: existing?.stableId ?? ('newId' in choice ? choice.newId : undefined) ?? ulid(), value: choice.value.trim(), label: choice.label.trim(), position, createdAt: existing?.createdAt ?? now, updatedAt: now }
    }) : []
    if (new Set(persistedChoices.map((choice) => choice.label.toLocaleLowerCase())).size !== persistedChoices.length) throw new ValidationError('Each choice needs a different label.')
    if (new Set(persistedChoices.map((choice) => choice.value)).size !== persistedChoices.length) throw new ValidationError('Each choice needs a different answer value.')
    if (new Set(persistedChoices.map(choice => choice.stableId)).size !== persistedChoices.length) throw new ValidationError('Choices must be distinct.')
    const rules = input.rules?.map(rule => ({ id: rule.id ?? ulid(), revisionId: draft.revision.id, sourceStepStableId: rule.sourceStepId, predicateKind: rule.predicateKind, expectedValueJson: JSON.stringify(rule.expectedValue), conditionJson: rule.condition ? JSON.stringify(rule.condition) : null, destinationStepStableId: rule.destinationStepId, position: rule.position, createdAt: now, updatedAt: now }))
    if (rules) {
      const nextSteps = rawSteps.map(step => step.stableId === input.stepId ? { ...step, questionType: selectedQuestionType, nextStepStableId: input.nextStepId === undefined ? step.nextStepStableId : input.nextStepId } : step)
      const nextChoices = [...rawChoices.filter(choice => choice.stepId !== selectedRawStep.id), ...persistedChoices.map(choice => ({ ...choice, stepId: selectedRawStep.id }))]
      const issues = validateRevisionGraph(nextSteps, nextChoices, rules, evaluateFlowPolicies(this.policyConfiguration)['flow.branch-selection.v1'],formSettings(snapshot.revision.formSettingsJson)).filter(issue => issue.reason.toLowerCase().includes('branch') || issue.reason.toLowerCase().includes('predicate'))
      if (issues.length) throw new ValidationError('Answer paths are invalid.', issues)
    }
    const updated = await this.repository.updateDraftStep({ operatorId: input.operatorId,
      flowId: input.flowId, revisionId: draft.revision.id, expectedVersion: input.expectedVersion, now,
      stepStableId: input.stepId, questionType: selected.kind === 'question' ? selectedQuestionType : null, prompt: input.prompt.trim(), required: selected.kind === 'question' ? input.required : false,
      helperText: input.helperText === undefined ? selected.helperText : input.helperText,
      nextStepStableId: input.nextStepId === undefined ? selected.nextStepId : input.nextStepId,
      questionSettingsJson: input.questionSettings === undefined ? (selected.questionSettings ? JSON.stringify(selected.questionSettings) : null) : (input.questionSettings ? JSON.stringify(input.questionSettings) : null),
      choices: persistedChoices, rules,
    })
    if (!updated) return draftConflict((await this.requireWorkspaceFlow(input.workspaceId, input.flowId)).draftVersion)
    return { kind: 'updated' as const, draftVersion: input.expectedVersion + 1, step: publicSteps([updated])[0] }
  }

  async updateScreen(input:{operatorId?:string;workspaceId:string;flowId:string;stepId:string;expectedVersion:number;layout:ScreenLayout|null}) {
    const snapshot=await this.requireDraftSnapshot(input.workspaceId,input.flowId)
    if(snapshot.flow.draftVersion!==input.expectedVersion) return draftConflict(snapshot.flow.draftVersion)
    if(snapshot.flow.status==='archived') throw new ValidationError('Duplicate an archived flow before editing.')
    const changes=screenChanges(this.builderDraft(snapshot),input.stepId,input.layout)
    const videoIssues = questionVideoIssues(this.builderDraft(snapshot).steps.map(step => {
      const change = changes.find(item => item.id === step.id)
      return change ? { ...step, questionSettings: change.settings } : step
    }))
    if (videoIssues.length) throw new ValidationError('Question video settings are invalid.', videoIssues)
    const saved=await this.repository.updateScreen({...input,revisionId:snapshot.revision.id,now:new Date().toISOString(),changes})
    return saved?{kind:'updated' as const,draftVersion:input.expectedVersion+1}:draftConflict((await this.requireWorkspaceFlow(input.workspaceId,input.flowId)).draftVersion)
  }

  async addDraftStep(input: { operatorId?: string; workspaceId: string; flowId: string; expectedVersion: number; step: DraftStepInput }) {
    const draft = await this.getBuilderDraft(input.workspaceId, input.flowId)
    if (input.expectedVersion !== draft.flow.draftVersion) return draftConflict(draft.flow.draftVersion)
    if (draft.flow.status === 'archived') throw new ValidationError('Duplicate an archived flow to create an editable draft.')
    if (input.step.kind === 'welcome' && draft.steps.some((step) => step.kind === 'welcome')) throw new ValidationError('A flow may contain only one welcome screen.')
    const capacityIssue = structureLimitIssue([...draft.steps, input.step])
    if (capacityIssue) throw new ValidationError(capacityIssue)
    if ((input.step.choices?.length ?? 0) > choiceLimit(input.step.questionType)) throw new ValidationError('This question exceeds its configured choice limit.')
    const completionIndex = draft.steps.findIndex((step) => step.kind === 'completion')
    const position = input.step.kind === 'welcome' ? 0 : (input.step.kind === 'question' || input.step.kind === 'payment') && completionIndex >= 0 ? completionIndex : draft.steps.length
    const following = draft.steps[position]
    const previous = draft.steps[position - 1]
    const nextId = input.step.nextStepId ?? (input.step.kind === 'completion' ? null : following?.id ?? null)
    // Complete an unfinished sequence, but preserve every existing answer path.
    // Inserting before a completion never opts earlier questions into this one.
    const connectPrevious = !following && previous && previous.kind !== 'completion' && previous.nextStepId === null ? previous.id : undefined
    const now = new Date().toISOString()
    const stableId = ulid()
    const stepId = ulid()
    const videoIssues = questionVideoIssues([...draft.steps, { ...input.step, id: stableId }])
    if (videoIssues.length) throw new ValidationError('Question video settings are invalid.', videoIssues)
    if (input.step.kind === 'question' && !input.step.questionType) throw new ValidationError('A question needs a question type.')
    if (input.step.kind !== 'question' && input.step.questionType) throw new ValidationError('Only questions can have a question type.')
    if (!typeSettingsValid(input.step.questionType, input.step.questionSettings ?? {})) throw new ValidationError('This question has invalid type-specific settings.')
    const paymentIssue = paymentStepSettingsIssue(input.step.kind, input.step.questionSettings)
    if (paymentIssue) throw new ValidationError(paymentIssue)
    const choiceIdMap = new Map<string, string>()
    const choices = (input.step.choices ?? []).map((choice, position) => { const stableId = ulid(); if ('id' in choice && typeof choice.id === 'string') choiceIdMap.set(choice.id, stableId); return { id: ulid(), stepId, stableId, value: choice.value.trim(), label: choice.label.trim(), position, createdAt: now, updatedAt: now } })
    if (choices.some((choice) => !choice.value || !choice.label)) throw new ValidationError('Every choice needs a value and label.')
    const created = await this.repository.createDraftStep({ operatorId: input.operatorId,
      flowId: input.flowId, revisionId: draft.revision.id, expectedVersion: input.expectedVersion, now, connectPrevious,
      step: {
        id: stepId, revisionId: draft.revision.id, position, stableId, kind: input.step.kind,
        questionType: input.step.questionType, prompt: input.step.prompt.trim(), helperText: input.step.helperText ?? null,
        required: input.step.kind === 'question' && Boolean(input.step.required), nextStepStableId: nextId,
        questionSettingsJson: remapChoiceSettings(input.step.questionSettings ? JSON.stringify(input.step.questionSettings) : null, choiceIdMap), createdAt: now, updatedAt: now,
      },
      choices,
    })
    if (!created) return draftConflict((await this.requireWorkspaceFlow(input.workspaceId, input.flowId)).draftVersion)
    return { kind: 'created' as const, draftVersion: input.expectedVersion + 1, step: publicSteps([created])[0] }
  }

  async duplicateDraftStep(input: { operatorId?: string; workspaceId: string; flowId: string; expectedVersion: number; stepId: string }) {
    const draft = await this.getBuilderDraft(input.workspaceId, input.flowId)
    if (input.expectedVersion !== draft.flow.draftVersion) return draftConflict(draft.flow.draftVersion)
    const source = draft.steps.find((step) => step.id === input.stepId)
    if (!source) throw new NotFoundError('The requested draft step does not exist.')
    return this.addDraftStep({
      operatorId: input.operatorId,
      workspaceId: input.workspaceId,
      flowId: input.flowId,
      expectedVersion: input.expectedVersion,
      step: { ...source, kind: source.kind, questionType: source.questionType, choices: draft.choices.filter((choice) => choice.stepId === source.id).map((choice) => ({ id: choice.id, value: choice.value, label: choice.label })) },
    })
  }

  async deleteDraftStep(input: { operatorId?: string; workspaceId: string; flowId: string; expectedVersion: number; stepId: string }) {
    const draft = await this.getBuilderDraft(input.workspaceId, input.flowId)
    if (input.expectedVersion !== draft.flow.draftVersion) return draftConflict(draft.flow.draftVersion)
    if (!draft.steps.some(step => step.id === input.stepId)) throw new NotFoundError('The requested draft step does not exist.')
    const now = new Date().toISOString()
    const deleted = await this.repository.deleteDraftStep({ operatorId: input.operatorId, flowId: input.flowId, revisionId: draft.revision.id, expectedVersion: input.expectedVersion, now, stepStableId: input.stepId })
    if (!deleted) return draftConflict((await this.requireWorkspaceFlow(input.workspaceId, input.flowId)).draftVersion)
    return { kind: 'deleted' as const, draftVersion: input.expectedVersion + 1 }
  }

  async reorderDraftSteps(input: { operatorId?: string; workspaceId: string; flowId: string; expectedVersion: number; orderedStepIds: string[] }) {
    const draft = await this.getBuilderDraft(input.workspaceId, input.flowId)
    if (input.expectedVersion !== draft.flow.draftVersion) return draftConflict(draft.flow.draftVersion)
    if (new Set(input.orderedStepIds).size !== draft.steps.length || input.orderedStepIds.length !== draft.steps.length || input.orderedStepIds.some((id) => !draft.steps.some((step) => step.id === id))) throw new ValidationError('Reordering must include every current draft step exactly once.')
    const welcome = draft.steps.find((step) => step.kind === 'welcome')
    if (welcome && input.orderedStepIds[0] !== welcome.id) throw new ValidationError('A welcome screen can only be first.')
    const reordered = await this.repository.reorderDraftSteps({ operatorId: input.operatorId, flowId: input.flowId, revisionId: draft.revision.id, expectedVersion: input.expectedVersion, now: new Date().toISOString(), orderedStableIds: input.orderedStepIds })
    if (!reordered) return draftConflict((await this.requireWorkspaceFlow(input.workspaceId, input.flowId)).draftVersion)
    return { kind: 'reordered' as const, draftVersion: input.expectedVersion + 1 }
  }

  async replaceDraftBranchRules(input: { operatorId?: string; workspaceId: string; flowId: string; expectedVersion: number; rules: BranchInput[] }) {
    const snapshot = await this.requireDraftSnapshot(input.workspaceId, input.flowId)
    const draft = this.builderDraft(snapshot)
    if (input.expectedVersion !== draft.flow.draftVersion) return draftConflict(draft.flow.draftVersion)
    const now = new Date().toISOString()
    const rules = input.rules.map((rule) => ({ id: rule.id ?? ulid(), revisionId: draft.revision.id, sourceStepStableId: rule.sourceStepId, predicateKind: rule.predicateKind, expectedValueJson: JSON.stringify(rule.expectedValue), conditionJson: rule.condition ? JSON.stringify(rule.condition) : null, destinationStepStableId: rule.destinationStepId, position: rule.position, createdAt: now, updatedAt: now }))
    if (draft.flow.status === 'archived') throw new ValidationError('An archived flow cannot be published or reopened. Duplicate it to create a separate draft.')
    const { steps: rawSteps, choices: rawChoices } = snapshot
    const graphIssues = validateRevisionGraph(rawSteps, rawChoices, rules, evaluateFlowPolicies(this.policyConfiguration)['flow.branch-selection.v1'],formSettings(snapshot.revision.formSettingsJson))
      .filter((issue) => issue.reason.toLowerCase().includes('branch') || issue.reason.toLowerCase().includes('predicate'))
    if (graphIssues.length > 0) throw new ValidationError('Branch rules are invalid.', graphIssues)
    const replaced = await this.repository.replaceDraftBranchRules({ operatorId: input.operatorId, flowId: input.flowId, revisionId: draft.revision.id, expectedVersion: input.expectedVersion, now, rules })
    if (!replaced) return draftConflict((await this.requireWorkspaceFlow(input.workspaceId, input.flowId)).draftVersion)
    return { kind: 'updated' as const, draftVersion: input.expectedVersion + 1 }
  }

  async previewDraft(input: { operatorId?: string; workspaceId: string; flowId: string; answers: Record<string, unknown>; hidden?:Record<string,unknown> }) {
    const { flow, revision, steps, choices, rules } = await this.repository.getWorkspaceDraftSnapshot(input.workspaceId, input.flowId)
    if (!flow || !revision) throw new NotFoundError('The requested flow has no editable draft.')
    const answerIssues = Object.keys(input.answers).filter(id => !steps.some(step => step.stableId === id)).map(stepId => ({ stepId, reason: 'This draft has no question with this ID.' }))
    const receipt = { preview: true as const, draftVersion: flow.draftVersion, answerIssues }
    const byStableId = new Map(steps.map((step) => [step.stableId, step]))
    const first = steps[0]
    if (!first) return { ...receipt, screens: [], complete: false, reason: 'The draft has no first screen.' }
    const screens: Array<{ stepId: string; evaluations: ReturnType<typeof resolveNextStep>['evaluations']; selectedRuleId: string | null; nextStepId: string | null }> = []
    const seen = new Set<string>()
    const settings=formSettings(revision.formSettingsJson), hidden=normalizeHidden(settings,input.hidden ?? {})
    const accepted: Record<string, unknown> = {}
    const values=()=>formAnswerContext(settings,accepted,hidden)
    let current: StoredStep | undefined = first
    while (current && !seen.has(current.stableId) && screens.length <= steps.length) {
      const step: StoredStep = current
      seen.add(step.stableId)
      const condition = visibilityCondition(publicSteps([step])[0])
      const visible = !condition || evaluateCondition(condition,values()).matched
      const answer = input.answers[step.stableId]
      if (visible && step.kind === 'question') {
        const reason = newAnswerIssue(publicSteps([step])[0], choices.filter(choice => choice.stepId === step.id).map(choice => choice.stableId), answer)
        if (reason) answerIssues.push({ stepId: step.stableId, reason })
        else if (!isUnanswered(answer)) accepted[step.stableId] = answer
      }
      const selection = resolveNextStep({ selection: evaluateFlowPolicies(this.policyConfiguration)['flow.branch-selection.v1'], step, rules: rules.filter((rule) => rule.sourceStepStableId === step.stableId), answers: values() })
      screens.push({ stepId: step.stableId, evaluations: selection.evaluations, selectedRuleId: selection.selectedRuleId, nextStepId: selection.nextStepId })
      if (step.kind === 'completion') return { ...receipt, screens, complete: true }
      current = selection.nextStepId ? byStableId.get(selection.nextStepId) : undefined
    }
    return { ...receipt, screens, complete: false, reason: current ? 'The draft branch graph cycles.' : 'The selected path does not reach a completion screen.' }
  }

  /** Everything that would refuse publication of the current draft, without publishing it. */
  async publicationIssues(workspaceId: string, flowId: string) {
    const snapshot = await this.requireDraftSnapshot(workspaceId, flowId)
    return this.draftIssues(workspaceId, flowId, snapshot, this.builderDraft(snapshot))
  }

  private async draftIssues(workspaceId: string, flowId: string, snapshot: Awaited<ReturnType<FlowService['requireDraftSnapshot']>>, draft: ReturnType<FlowService['builderDraft']>) {
    const { steps: rawSteps, choices: rawChoices, rules: rawRules } = snapshot
    const issues = validateRevisionGraph(rawSteps, rawChoices, rawRules, evaluateFlowPolicies(this.policyConfiguration)['flow.branch-selection.v1'], formSettings(snapshot.revision.formSettingsJson))
    issues.push(...respondentTextPublicationIssues(draft.formSettings.text))
    issues.push(...marketingPublicationIssues(draft.formSettings.marketing,draft.steps))
    for(const rule of draft.formSettings.answerAlerts??[]) {
      if(!await this.repository.validAlertRecipients(workspaceId,rule.recipientIds))issues.push({stepId:`alert:${rule.id}`,reason:`${rule.name}: choose active operators in this workspace.`})
      if(!await this.repository.validAlertChatTargets(workspaceId,flowId,rule.chatPlatforms??[]))issues.push({stepId:`alert:${rule.id}`,reason:`${rule.name}: choose connected chat targets for this form. Reconnect paused targets first.`})
    }
    issues.push(...answerAlertPublicationIssues(draft.formSettings.answerAlerts,draft))
    issues.push(...confirmationPublicationIssues(draft.formSettings.confirmation,draft))
    issues.push(...prefillPublicationIssues(draft.formSettings.prefill ?? [],draft.steps))
    issues.push(...hiddenPublicationIssues(formSettings(snapshot.revision.formSettingsJson)))
    issues.push(...linkPreviewPublicationIssues(draft.formSettings))
    return issues
  }

  async publishDraft(input: { operatorId?: string; workspaceId: string; flowId: string; expectedVersion: number; deadlineAt?: string | null; targetCompletedResponses?: number | null; answerMail?: NotificationMode }) {
    const snapshot = await this.requireDraftSnapshot(input.workspaceId, input.flowId)
    const draft = this.builderDraft(snapshot)
    if (input.expectedVersion !== draft.flow.draftVersion) return draftConflict(draft.flow.draftVersion)
    if (draft.flow.status === 'archived') throw new ValidationError('An archived flow cannot be published or reopened. Duplicate it to create a separate draft.')
    const { steps: rawSteps, choices: rawChoices, rules: rawRules } = snapshot
    const issues = await this.draftIssues(input.workspaceId, input.flowId, snapshot, draft)
    if (issues.length > 0) throw new ValidationError(publicationRefusal, issues)
    if (input.targetCompletedResponses !== undefined && input.targetCompletedResponses !== null && (!Number.isInteger(input.targetCompletedResponses) || input.targetCompletedResponses <= 0)) throw new ValidationError('A completion target must be a positive whole number.')
    if (input.deadlineAt && Number.isNaN(Date.parse(input.deadlineAt))) throw new ValidationError('A revision deadline must be an ISO timestamp.')
    const now = new Date().toISOString()
    // One way of writing a moment: the store compares deadlines as text.
    const deadlineAt = input.deadlineAt ? new Date(input.deadlineAt).toISOString() : null
    const limits = await this.currentLimits(snapshot)
    // The places belong to the form: publishing again keeps their number unless the owner gives another one, or null for no limit.
    const places = input.targetCompletedResponses === undefined ? limits?.targetCompletedResponses ?? null : input.targetCompletedResponses
    const tooFew = placesIssue(limits, places)
    if (tooFew) throw new ValidationError(tooFew)
    const nextDraftId = ulid()
    const newStepIdByOldId = new Map(rawSteps.map((step) => [step.id, ulid()]))
    const newDraft = { formSettingsJson: snapshot.revision.formSettingsJson, id: nextDraftId, flowId: input.flowId, number: draft.revision.number + 1, state: 'draft' as const, title: draft.flow.title, publishedAt: null, isCurrent: false, admissionClosedAt: null, admissionCloseReason: null, deadlineAt: null, deadlineTimeZone: null, targetCompletedResponses: null, policySnapshotJson: null, createdAt: now, updatedAt: now }
    const timeZone = await this.repository.getWorkspaceTimeZone(input.workspaceId)
    const previewDefaults = await this.previewDefaults?.(input.workspaceId)
    // A form with its own brand never shares the installation's logo (BRAND-001).
    const linkPreview = resolveLinkPreview(draft.formSettings, draft.flow.title, rawSteps, draft.formSettings.brand ? undefined : previewDefaults?.image, previewDefaults?.background)
    const published = await this.repository.publishDraft({ operatorId: input.operatorId,
      flowId: input.flowId, revisionId: draft.revision.id, expectedVersion: input.expectedVersion, now, currentRevisionId: draft.revision.id,
      newDraft,
      newSteps: rawSteps.map((step) => ({ ...step, id: newStepIdByOldId.get(step.id)!, revisionId: nextDraftId, createdAt: now, updatedAt: now })),
      newChoices: rawChoices.map((choice) => ({ ...choice, id: ulid(), stepId: newStepIdByOldId.get(choice.stepId)!, createdAt: now, updatedAt: now })),
      newRules: rawRules.map((rule) => ({ ...rule, id: ulid(), revisionId: nextDraftId, createdAt: now, updatedAt: now })),
      policySnapshotJson: JSON.stringify({...evaluateFlowPolicies({...this.policyConfiguration,'response.review.v1':draft.formSettings.reviewBeforeSubmit === true,'response.identity.v1':(draft.formSettings.identityMode==='identified'||draft.formSettings.access?.mode==='email'||draft.formSettings.access?.mode==='signed')?'identified-public-link':'anonymous-public-link'}), ...sharedPlaces, linkPreview}), deadlineAt, deadlineTimeZone: deadlineAt ? timeZone ?? 'UTC' : null, targetCompletedResponses: places, answerMail: input.answerMail,
    })
    const flow = await this.requireWorkspaceFlow(input.workspaceId, input.flowId)
    if (!published) return draftConflict(flow.draftVersion)
    // Published without a free place, or with fewer places than people are paying for: nobody should still be able to pay for one that is not there.
    if (flow.status === 'closed' || places !== null) await this.endOpenCheckouts?.(flow.id)
    // A closing time that has already passed closes the form now, not at the next round or visit.
    const shut = deadlineAt !== null && deadlineAt <= now
    if (shut) await this.repository.closeExpiredRevision(draft.revision.id, now)
    return { kind: 'published' as const, revision: { id: draft.revision.id, number: draft.revision.number }, draftVersion: input.expectedVersion + 1, status: shut ? 'closed' as const : flow.status,
      currentLimits: await this.currentLimits({ flow, published: { ...snapshot.revision, deadlineAt } }) }
  }

  async closeFlow(workspaceId: string, flowId: string, operatorId?: string) {
    const flow = await this.requireWorkspaceFlow(workspaceId, flowId)
    if (!['open', 'closed'].includes(flow.status)) throw new ValidationError('Only a published flow can be closed.')
    await this.repository.closeFlow(flowId, new Date().toISOString(), operatorId)
  }

  async reopenFlow(workspaceId: string, flowId: string, operatorId: string) {
    const flow = await this.requireWorkspaceFlow(workspaceId, flowId)
    if (flow.status !== 'closed') throw new ValidationError('Only a closed flow can be reopened.')
    const revision = await this.repository.findCurrentPublishedRevision(flowId)
    if (!revision) throw new NotFoundError('This flow has no published revision to reopen.')
    if (!await this.repository.reopenFlow(flowId, new Date().toISOString(), operatorId)) throw new ValidationError('This revision cannot reopen while its deadline or completion target is still satisfied.')
  }

  async archiveFlow(workspaceId: string, flowId: string, operatorId?: string) {
    const flow = await this.requireWorkspaceFlow(workspaceId, flowId)
    if (flow.status === 'archived') throw new ValidationError('An archived flow cannot reopen.')
    await this.repository.archiveFlow(flowId, new Date().toISOString(), operatorId)
  }

  async restoreFlow(workspaceId: string, flowId: string, operatorId?: string) {
    const flow = await this.requireWorkspaceFlow(workspaceId, flowId)
    if (flow.status !== 'archived') throw new ValidationError('Only an archived flow can be restored.')
    await this.repository.restoreFlow(flowId, new Date().toISOString(), operatorId)
  }

  async createIdentityLink(workspaceId: string, flowId: string, revisionId: string, values: Record<string, unknown>, secret: string) {
    const flow = await this.requireWorkspaceFlow(workspaceId, flowId)
    const revision = await this.repository.findCurrentPublishedRevision(flow.id)
    if (!revision || revision.id !== revisionId || flow.status !== 'open') throw new ValidationError('Choose the current open published revision before creating an identifying link.')
    const token = await issueIdentityLink(secret, {workspaceId, flowId, revisionId}, formSettings(revision.formSettingsJson), values)
    return { revisionId, path: `/f/${encodeURIComponent(flow.slug)}?identity=${encodeURIComponent(token)}` }
  }

  /** A deadline already holds at its instant. This lets every list and page show the form as closed too. */
  async closeExpired(now: string) {
    for (const id of await this.repository.listExpiredRevisions(now, 100)) await this.repository.closeExpiredRevision(id, now)
  }

  async getPublicFlow(slug: string, accessToken?:string, identityLink?: string, secret?: string) {
    const resolved = await this.repository.getCurrentPublicSnapshot(slug)
    const flow = resolved?.flow
    if (!flow || flow.status === 'draft' || flow.status === 'archived') throw new NotFoundError('This flow is not available for responses.')
    const revision = resolved?.revision
    if (!revision) throw new NotFoundError('This flow has no published revision.')
    const expired = revision.deadlineAt && Date.parse(revision.deadlineAt) <= Date.now()
    if (expired) await this.repository.closeExpiredRevision(revision.id, new Date().toISOString())
    if (resolved.placesGone && flow.status === 'open') await this.repository.closeFull(flow.id, new Date().toISOString())
    if (flow.status === 'closed' || revision.admissionClosedAt || expired || resolved.placesGone) throw new FlowClosedError(closedFlowFor(resolved.placesGone ? { ...revision, admissionCloseReason: revision.admissionCloseReason ?? 'target' } : revision, flow.slug))
    if (revision.targetCompletedResponses !== null) await this.responseRepository.requireFree({ id: flow.id, title: revision.title, slug: flow.slug })
    if(formSettings(revision.formSettingsJson).access){
      if(!this.access)throw new ValidationError('Access verification is unavailable.')
      await this.access.require(formSettings(revision.formSettingsJson),revision.id,revision.title,flow.slug,accessToken)
    }
    const settings = formSettings(revision.formSettingsJson)
    const fixed = identityLink ? await readIdentityLink(secret ?? '', identityLink, {workspaceId:flow.workspaceId,flowId:flow.id,revisionId:revision.id}, settings) : undefined
    const { steps, choices, rules } = resolved
    return presentFlow({ ...(identityLink ? {identityLink, hiddenContext:normalizeHidden(settings,fixed!)} : {}), formSettings: formSettings(revision.formSettingsJson), reviewBeforeSubmit: revisionReviewEnabled(revision.policySnapshotJson), branchSelection: revisionBranchSelection(revision.policySnapshotJson), flow: { id: flow.id, slug: flow.slug, title: flow.title }, revision: this.publicRevision(revision), steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules) })
  }

  private async requireWorkspaceFlow(workspaceId: string, flowId: string) {
    const flow = await this.repository.findWorkspaceFlow(flowId, workspaceId)
    if (!flow) throw new NotFoundError('The requested flow does not exist.')
    return flow
  }

  private publicRevision(revision: { id: string; number: number; publishedAt: string | null; deadlineAt: string | null; targetCompletedResponses: number | null }) {
    return { id: revision.id, number: revision.number, publishedAt: revision.publishedAt, deadlineAt: revision.deadlineAt, targetCompletedResponses: revision.targetCompletedResponses }
  }
}
