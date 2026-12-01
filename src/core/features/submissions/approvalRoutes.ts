import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { resourceId, validateInput } from '../../shared/validation'
import { approvalDecisionInput, approvalPlanInput, approvalToken } from './approvalModel'
import { readSubmissionApprovals, recordApprovalDecision } from './approvalDecisions'
import { issueApprovalLink, readExternalApproval, verifyApprovalLink } from './approvalLinks'
import { readApprovalPlan, saveApprovalPlan } from './approvalPlan'

const root = '/api/app/flows/:flowId/submissions'
const external = '/api/approval/:responseId/:stepId'
const flowParams = z.object({ flowId: resourceId })
const responseParams = flowParams.extend({ responseId: resourceId })
const externalParams = z.object({ responseId: resourceId, stepId: z.string().regex(/^[a-f0-9]{32}$/) })
const stepParams = flowParams.extend(externalParams.shape)
const publicOpen = z.object({ token: approvalToken }).strict()
const publicDecision = approvalDecisionInput.extend(publicOpen.shape)

function scope(c: Context<WorkerEnvironment>) {
  const { workspaceId, operatorId } = c.get('operatorSession')
  return { workspaceId, operatorId, flowId: c.req.param('flowId')! }
}
function db(c: Context<WorkerEnvironment>) { return c.get('platform').databaseBinding }
function secret(c: Context<WorkerEnvironment>) { return c.get('platform').configuration.sessionSecret }

export function registerApprovalRoutes(app: Hono<WorkerEnvironment>) {
  app.use('/api/approval/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Content-Type-Options', 'nosniff')
    await next()
  })
  app.get(`${root}/approval-plan`, validateInput('param', flowParams), async c => c.json(await readApprovalPlan(db(c), scope(c))))
  app.post(`${root}/approval-plan`, validateInput('param', flowParams), validateInput('json', approvalPlanInput), async c =>
    c.json(await saveApprovalPlan(db(c), scope(c), c.req.valid('json'))))
  app.get(`${root}/:responseId/approvals`, validateInput('param', responseParams), async c =>
    c.json(await readSubmissionApprovals(db(c), scope(c), c.req.valid('param').responseId)))
  app.post(`${root}/:responseId/approvals/:stepId/decision`, validateInput('param', stepParams), validateInput('json', approvalDecisionInput), async c => {
    const { responseId, stepId } = c.req.valid('param')
    return c.json(await recordApprovalDecision(db(c), responseId, stepId, c.req.valid('json'), { scope: scope(c) }))
  })
  app.post(`${root}/:responseId/approvals/:stepId/link`, validateInput('param', stepParams), async c => {
    const { responseId, stepId } = c.req.valid('param')
    c.header('Cache-Control', 'no-store')
    return c.json(await issueApprovalLink(db(c), secret(c), scope(c), responseId, stepId))
  })
  app.post(`${external}/open`, validateInput('param', externalParams), validateInput('json', publicOpen), async c => {
    const { responseId, stepId } = c.req.valid('param')
    const nonce = await verifyApprovalLink(secret(c), responseId, stepId, c.req.valid('json').token)
    return c.json(await readExternalApproval(db(c), responseId, stepId, nonce))
  })
  app.post(`${external}/decision`, validateInput('param', externalParams), validateInput('json', publicDecision), async c => {
    const { responseId, stepId } = c.req.valid('param')
    const { token, ...input } = c.req.valid('json')
    const nonce = await verifyApprovalLink(secret(c), responseId, stepId, token)
    return c.json(await recordApprovalDecision(db(c), responseId, stepId, input, { nonce }))
  })
}
