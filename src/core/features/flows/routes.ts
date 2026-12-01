import { ResponseEdits } from '../responses'
import { logoByteLimit } from '../brand'
import { ledgerFilterSchema } from '../reporting'
import { bodyLimit } from 'hono/body-limit'
import { AccessRequiredError } from '../restricted-access'
import { recordOperatorAudit } from '../audit'
import { hiddenSettingsIssue, type FormSettings } from '../../shared/hiddenFields'
import { conditionShape } from '../../shared/conditionValidation'
import type { Condition } from '../../shared/conditions'
import { formLimits } from '../../shared/formLimits'
import { questionTypes } from '../../shared/questionKinds'
import { validateInput as zValidator, resourceId, flowSlug, emptyMutationBody, answerValue } from '../../shared/validation'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import type { RequestServices } from '../../app/request-context'
import { FlowClosedError, PencilError, RateLimitError, ValidationError } from '../../shared/errors'
import { requireSameOriginRequest } from '../auth'

const questionType = z.enum(questionTypes)
const stepSchema = z.object({
  kind: z.enum(['welcome', 'question', 'payment', 'completion']),
  questionType: questionType.nullable(),
  prompt: z.string().trim().max(1000),
  helperText: z.string().trim().max(1000).nullable().optional(),
  required: z.boolean().optional(),
  nextStepId: resourceId.nullable().optional(),
  questionSettings: z.record(z.string(), z.unknown()).nullable().optional(),
  choices: z.array(z.object({ value: z.string().trim().min(1).max(200), label: z.string().trim().min(1).max(300) })).max(formLimits.questions.dropdownChoices).optional(),
})

const branchesSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  rules: z.array(z.object({
    id: resourceId.optional(),
    sourceStepId: resourceId,
    predicateKind: z.enum(['equals', 'greater_than', 'greater_than_or_equal', 'less_than', 'less_than_or_equal', 'any_of', 'all_of']),
    expectedValue: z.unknown(),
    condition: z.custom<Condition>(conditionShape).nullable().optional(),
    destinationStepId: resourceId,
    position: z.number().int().nonnegative(),
  })).max(100),
})

const updateDraftSchema = z.object({
  rules: branchesSchema.shape.rules.optional(),
  stepId: resourceId,
  prompt: z.string().trim().min(1).max(1000),
  required: z.boolean(),
  expectedVersion: z.number().int().nonnegative(),
  helperText: z.string().trim().max(1000).nullable().optional(),
  nextStepId: resourceId.nullable().optional(),
  questionSettings: z.record(z.string(), z.unknown()).nullable().optional(),
  questionType: questionType.nullable().optional(),
  choices: z.array(z.object({ id: resourceId.optional(), newId: resourceId.optional(), value: z.string().trim().max(200), label: z.string().trim().max(300) })).max(formLimits.questions.dropdownChoices).optional(),
})

function failure(context: Context<WorkerEnvironment>, error: unknown) {
  if(error instanceof AccessRequiredError)return context.json({error:error.code,message:error.message,restriction:error.requirement},403)
  if (error instanceof PencilError) {
    if (error instanceof FlowClosedError) return context.json({ error: error.code, message: error.message, closedFlow: error.flow }, 409)
    const status = error instanceof RateLimitError ? 429 : error.code === 'NOT_FOUND' ? 404 : 400
    return context.json({ error: error.code, message: error.message, ...(error instanceof Error && 'details' in error && error.details ? { details: error.details } : {}) }, status)
  }
  throw error
}

export function registerFlowRoutes(app: Hono<WorkerEnvironment>, services: RequestServices) {
  app.post('/api/app/flows/:flowId/identity-links', zValidator('param', z.object({flowId:resourceId})), zValidator('json',z.object({revisionId:resourceId,values:z.record(z.string().max(64),z.union([z.string().max(1000),z.number(),z.boolean()])).refine(value=>Object.keys(value).length<=20)}).strict()), async context => {
    try {
      requireSameOriginRequest(context.req.raw)
      const {revisionId,values}=context.req.valid('json')
      return context.json(await services(context).flows.createIdentityLink(context.get('operatorSession').workspaceId,context.req.param('flowId'),revisionId,values,context.get('platform').configuration.sessionSecret),201)
    } catch(error) { return failure(context,error) }
  })
  app.get('/api/app/dashboard', zValidator('query', z.object({ status: z.enum(['draft', 'open', 'closed', 'archived']).optional() })), async (context) => {
    try {
      return context.json(await services(context).flows.listDashboard(context.get('operatorSession').workspaceId, context.req.valid('query').status))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.get('/api/app/templates', async context => context.json(await services(context).templates.list(context.get('operatorSession').workspaceId)))
  app.post('/api/app/flows/:flowId/templates', zValidator('param', z.object({flowId:resourceId})), zValidator('json', z.object({name:z.string().trim().min(1).max(100),source:z.enum(['draft','published']),expectedVersion:z.number().int().nonnegative()})), async context => {
    try { requireSameOriginRequest(context.req.raw); return context.json(await services(context).templates.save({...context.req.valid('json'),flowId:context.req.param('flowId'),...context.get('operatorSession')}),201) } catch(error) { return failure(context,error) }
  })
  app.delete('/api/app/templates/:templateId', zValidator('param', z.object({templateId:resourceId})), async context => {
    try { requireSameOriginRequest(context.req.raw); await services(context).templates.retire(context.get('operatorSession').workspaceId,context.req.param('templateId')); return context.body(null,204) } catch(error) { return failure(context,error) }
  })
  app.post('/api/app/templates/:templateId/flows', zValidator('param', z.object({templateId:resourceId})), zValidator('json', z.object({title:z.string().trim().min(1).max(200),slug:z.string().trim().min(1).max(120)})), async context => {
    try { requireSameOriginRequest(context.req.raw); return context.json(await services(context).templates.create({...context.req.valid('json'),templateId:context.req.param('templateId'),workspaceId:context.get('operatorSession').workspaceId}),201) } catch(error) { return failure(context,error) }
  })

  app.post('/api/app/flows', zValidator('json', z.object({ title: z.string().trim().min(1).max(200), slug: z.string().trim().min(1).max(120), template: z.enum(['feedback', 'nps', 'lead', 'customer-1', 'customer-2', 'customer-3', 'customer-4', 'customer-5', 'customer-6', 'recommendation-1', 'recommendation-2', 'recommendation-3', 'recommendation-4', 'recommendation-5', 'recommendation-6', 'satisfaction-1', 'satisfaction-2', 'satisfaction-3', 'satisfaction-4', 'satisfaction-5', 'satisfaction-6', 'effort-1', 'effort-2', 'effort-3', 'effort-4', 'effort-5', 'effort-6', 'research-1', 'research-2', 'research-3', 'research-4', 'research-5', 'research-6', 'employee-1', 'employee-2', 'employee-3', 'employee-4', 'employee-5', 'employee-6', 'event-1', 'event-2', 'event-3', 'event-4', 'event-5', 'event-6', 'contact-1', 'contact-2', 'contact-3', 'contact-4', 'contact-5', 'contact-6', 'orders-1', 'orders-2', 'orders-3', 'orders-4', 'orders-5', 'orders-6', 'jobs-1', 'jobs-2', 'jobs-3', 'jobs-4', 'jobs-5', 'jobs-6', 'intake-1', 'intake-2', 'intake-3', 'intake-4', 'intake-5', 'intake-6', 'vendor-1', 'vendor-2', 'vendor-3', 'vendor-4', 'vendor-5', 'vendor-6']).optional() })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.createDraftFlow({ workspaceId: context.get('operatorSession').workspaceId, ...context.req.valid('json') }), 201)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/duplicate', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', z.object({ title: z.string().trim().min(1).max(200), slug: z.string().trim().min(1).max(120) })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.duplicateFlow({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), ...context.req.valid('json') }), 201)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.get('/api/app/flows/:flowId/draft', zValidator('param', z.object({ flowId: resourceId })), async (context) => {
    try {
      return context.json(await services(context).flows.getBuilderDraft(context.get('operatorSession').workspaceId, context.req.param('flowId')))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.get('/api/app/flows/:flowId/results', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', ledgerFilterSchema.extend({allRevisions:z.enum(['true','false']).transform(value=>value==='true').default(false)})), async (context) => {
    try {
      const {allRevisions,...filter}=context.req.valid('query')
      return context.json(await services(context).flows.getFlowResults(context.get('operatorSession').workspaceId, context.req.param('flowId'), filter.revisionId, filter, allRevisions))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.put('/api/app/flows/:flowId/question-image', bodyLimit({ maxSize: logoByteLimit, onError: c => c.json({ error: 'VALIDATION_ERROR', message: 'The question image exceeds the upload limit.' }, 413) }), zValidator('param', z.object({ flowId: resourceId })), async context => {
    try {
      const { workspaceId } = context.get('operatorSession')
      const { flowId } = context.req.valid('param')
      const { flow } = await services(context).flows.getBuilderDraft(workspaceId, flowId)
      if (flow.status === 'archived') throw new ValidationError('Duplicate an archived flow before editing.')
      const mime = context.req.header('Content-Type') ?? ''
      const key = await services(context).previewAssets.storeImage(workspaceId, flowId, new Uint8Array(await context.req.arrayBuffer()), mime)
      return context.json({ key, mime }, 201)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.get('/api/app/flows/:flowId/question-image', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', z.object({ key: z.string().max(480), mime: z.enum(['image/png', 'image/jpeg', 'image/webp']) })), async context => {
    try {
      const { workspaceId } = context.get('operatorSession')
      const { flowId } = context.req.valid('param')
      await services(context).flows.getBuilderDraft(workspaceId, flowId)
      const { key, mime } = context.req.valid('query')
      const assets = services(context).previewAssets
      await assets.checkOwnedImage(workspaceId, flowId, key, mime)
      return await assets.read(key, 'attachment')
    } catch (error) {
      return failure(context, error)
    }
  })

  app.put('/api/app/flows/:flowId/draft', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', updateDraftSchema), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.updateBuilderDraft({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), ...context.req.valid('json') }))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/draft/steps', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', z.object({ expectedVersion: z.number().int().nonnegative(), step: stepSchema })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.addDraftStep({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), ...context.req.valid('json') }), 201)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/draft/steps/:stepId/duplicate', zValidator('param', z.object({ flowId: resourceId, stepId: resourceId })), zValidator('json', z.object({ expectedVersion: z.number().int().nonnegative() })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.duplicateDraftStep({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), stepId: context.req.param('stepId'), ...context.req.valid('json') }), 201)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.delete('/api/app/flows/:flowId/draft/steps/:stepId', zValidator('param', z.object({ flowId: resourceId, stepId: resourceId })), zValidator('json', z.object({ expectedVersion: z.number().int().nonnegative() })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.deleteDraftStep({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), stepId: context.req.param('stepId'), ...context.req.valid('json') }))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.put('/api/app/flows/:flowId/draft/settings', bodyLimit({maxSize:512*1024,onError:c=>c.json({error:'VALIDATION_ERROR',message:'Form settings exceed the upload limit.'},413)}), zValidator('param',z.object({flowId:resourceId})), zValidator('json',z.object({expectedVersion:z.number().int().nonnegative(),settings:z.custom<FormSettings>(value=>!hiddenSettingsIssue(value))})), async context => {
    try { requireSameOriginRequest(context.req.raw); return context.json(await services(context).flows.updateFormSettings({...context.req.valid('json'),flowId:context.req.param('flowId'),...context.get('operatorSession')})) } catch(error) {return failure(context,error)}
  })

  app.put('/api/app/flows/:flowId/draft/screen' , zValidator('param',z.object({flowId:resourceId})), zValidator('json',z.object({stepId:resourceId,expectedVersion:z.number().int().nonnegative(),layout:z.object({kind:z.enum(['page','group']),title:z.string().trim().min(1).max(200),description:z.string().max(1000).optional(),randomize:z.boolean().optional(),questionIds:z.array(resourceId).min(1).max(formLimits.questions.perRevision)}).nullable()})), async context => {
    try { requireSameOriginRequest(context.req.raw); return context.json(await services(context).flows.updateScreen({...context.req.valid('json'),flowId:context.req.param('flowId'),...context.get('operatorSession')})) } catch(error) {return failure(context,error)}
  })

  app.put('/api/app/flows/:flowId/draft/order', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', z.object({ expectedVersion: z.number().int().nonnegative(), orderedStepIds: z.array(resourceId).max(formLimits.steps.perRevision) })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.reorderDraftSteps({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), ...context.req.valid('json') }))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.put('/api/app/flows/:flowId/draft/branches', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', branchesSchema), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.replaceDraftBranchRules({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), ...context.req.valid('json') }))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/draft/preview', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', z.object({ hidden:z.record(z.string().max(64),z.union([z.string().max(1000),z.number(),z.boolean()])).refine(value=>Object.keys(value).length<=100).optional(), answers: z.record(resourceId, answerValue).refine(answers => Object.keys(answers).length <= formLimits.questions.perRevision) })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      return context.json(await services(context).flows.previewDraft({ workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), ...context.req.valid('json') }))
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/publish', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', z.object({ expectedVersion: z.number().int().nonnegative(), deadlineAt: z.string().datetime().nullable().optional(), targetCompletedResponses: z.number().int().positive().nullable().optional() })), async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      const published = await services(context).flows.publishDraft({ operatorId: context.get('operatorSession').operatorId, workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), ...context.req.valid('json') })
      if (published.kind === 'published') await recordOperatorAudit(context, 'flow.published', { type: 'flow', id: context.req.param('flowId') }, { revision: published.revision.number })
      return context.json(published, 201)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/close', zValidator('param', z.object({ flowId: resourceId })), emptyMutationBody, async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      await services(context).flows.closeFlow(context.get('operatorSession').workspaceId, context.req.param('flowId'), context.get('operatorSession').operatorId)
      return context.body(null, 204)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/reopen', zValidator('param', z.object({ flowId: resourceId })), emptyMutationBody, async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      await services(context).flows.reopenFlow(context.get('operatorSession').workspaceId, context.req.param('flowId'), context.get('operatorSession').operatorId)
      return context.body(null, 204)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/archive', zValidator('param', z.object({ flowId: resourceId })), emptyMutationBody, async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      await services(context).flows.archiveFlow(context.get('operatorSession').workspaceId, context.req.param('flowId'), context.get('operatorSession').operatorId)
      return context.body(null, 204)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.post('/api/app/flows/:flowId/restore', zValidator('param', z.object({ flowId: resourceId })), emptyMutationBody, async (context) => {
    try {
      requireSameOriginRequest(context.req.raw)
      await services(context).flows.restoreFlow(context.get('operatorSession').workspaceId, context.req.param('flowId'), context.get('operatorSession').operatorId)
      return context.body(null, 204)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.get('/api/public/flows/:slug/question-image/:revisionId/:stepId', zValidator('param', z.object({ slug: flowSlug, revisionId: resourceId, stepId: resourceId })), async context => {
    try {
      const params = context.req.valid('param')
      const { responses, flows, previewAssets } = services(context)
      const accessToken = context.req.header('x-pencil-access')
      const key = await flows.publishedQuestionImage({ ...params, accessToken, authorizesRevision: async () => {
        const sessionId = context.req.header('x-pencil-response-session')
        const sessionToken = context.req.header('x-pencil-response-proof')
        if (sessionId && sessionToken && await responses.hasQuestionImageSession(params.revisionId, sessionId, sessionToken)) return true
        const editToken = context.req.header('x-pencil-response-edit')
        if (editToken && await new ResponseEdits(context.get('platform').databaseBinding).authorizesQuestionImage(params.slug, params.revisionId, editToken)) return true
        const invitationToken = context.req.header('x-pencil-invitation')
        return invitationToken ? responses.hasQuestionImageInvitation(params.slug, params.revisionId, invitationToken, accessToken) : false
      } })
      const image = await previewAssets.read(key, 'attachment')
      return context.newResponse(image.body, image)
    } catch (error) {
      return failure(context, error)
    }
  })

  app.get('/api/public/flows/:slug', zValidator('param', z.object({ slug: flowSlug })), zValidator('query',z.object({identity:z.string().max(40000).optional(),collector:z.string().regex(/^[a-f0-9]{32}$/).optional(),source:z.enum(['direct','embed']).default('direct')})), async (context) => {
    try {
      const flow=await services(context).flows.getPublicFlow(context.req.param('slug'),context.req.header('x-pencil-access'),context.req.valid('query').identity,context.get('platform').configuration.sessionSecret)
      const {source,collector}=context.req.valid('query')
      await services(context).collectors.requireOpen(flow.flow.id,source,collector)
      return context.json(flow)
    } catch (error) {
      return failure(context, error)
    }
  })
}
