import type { PencilServices } from '../../app/services'
import { PencilError } from '../../shared/errors'
import { normalizeHidden } from '../../shared/hiddenFields'
import { impressionHash, readSurveyIdentity, sealSurveyGrant } from './survey-credentials'
import { surveyGrantParameter, type SurveyTrigger } from './survey-model'
import type { SurveyRepository } from './survey-repository'

export async function triggeredSurvey(repository: SurveyRepository, services: PencilServices,
  scope: { workspaceId: string; origin: string; audience: string }, secret: string, input: SurveyTrigger) {
  const now = Date.now(), { workspaceId, origin } = scope
  const [workspace, candidates] = await Promise.all([
    repository.workspace(workspaceId), repository.candidates(workspaceId, input.path, input.event, now),
  ])
  if (!candidates.length) return undefined
  const signedIdentity = await readSurveyIdentity(input.identity, workspace.publicKey, scope, now)
  const visitorHash = await impressionHash(secret, [workspaceId, 'browser', origin, input.visitor])
  const subjectHash = signedIdentity ? await impressionHash(secret, [workspaceId, 'account', signedIdentity.subject]) : null

  for (const survey of candidates) {
    if (!Object.entries(survey.attributes).every(([key, value]) => Object.hasOwn(input.attributes, key) && input.attributes[key] === value)) continue
    if (survey.samplePercent < 100) {
      const sample = await impressionHash(secret, [workspaceId, 'sample', survey.flowId, subjectHash ?? visitorHash])
      const bucket = Buffer.from(sample, 'base64url').readUInt32BE() / 2 ** 32
      if (bucket * 100 >= survey.samplePercent) continue
    }

    const flow = await availableFlow(services, survey)
    if (!flow || flow.revision.id !== survey.revisionId) continue
    const settings = flow.formSettings
    const identity = settings.identityMode === 'identified' ? signedIdentity : undefined
    const identifying = new Set(settings.hiddenFields.filter(field => field.category === 'identifying').map(field => field.name))
    const hidden = Object.fromEntries(Object.entries(input.hidden).filter(([name]) => !identifying.has(name)))
    const context = normalizeHidden({ ...settings, identityMode: identity ? 'identified' : 'anonymous' }, { ...hidden, ...identity?.hidden })
    context.discarded += Object.keys(input.hidden).length - Object.keys(hidden).length
    if (identity) context.verifiedSubject = identity.subject
    const id = crypto.randomUUID()
    const token = await sealSurveyGrant(secret, { workspaceId, flowId: survey.flowId, revisionId: survey.revisionId },
      { id, origin, context, contactId: identity?.contactId, expiresAt: now + 60 * 60_000 })
    if (await repository.reserve({ id, workspaceId, flowId: survey.flowId, revisionId: survey.revisionId, visitorHash, subjectHash,
      origin, now, survey, workspace })) return { path: '/embed/' + encodeURIComponent(survey.slug) + '?' + new URLSearchParams({ [surveyGrantParameter]: token }) }
  }
}

async function availableFlow(services: PencilServices, survey: { slug: string; flowId: string }) {
  try {
    const flow = await services.flows.getPublicFlow(survey.slug)
    if (flow.flow.id !== survey.flowId) return undefined
    await services.collectors.requireOpen(survey.flowId, 'embed')
    return flow
  } catch (error) {
    if (error instanceof PencilError && ['FLOW_CLOSED', 'COLLECTOR_CLOSED', 'NOT_FOUND', 'ACCESS_REQUIRED'].includes(error.code)) return undefined
    throw error
  }
}
