import { registerSubmissionAttachmentRoutes } from './attachments'
import { recordOperatorAudit } from '../audit'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { resourceId, validateInput } from '../../shared/validation'
import { submissionBulkSchema, submissionReadSchema, submissionStatusSchema } from './model'
import { registerSubmissionPdfRoutes } from './pdf-routes'
import type { SubmissionService } from './service'

/** Mount behind the app's native operator-session middleware. Every service call is scoped from that session. */
export function registerSubmissionRoutes(app: Hono<WorkerEnvironment>, service: (context: Context<WorkerEnvironment>) => SubmissionService) {
  registerSubmissionAttachmentRoutes(app)
  registerSubmissionPdfRoutes(app)
  const flow = validateInput('param', z.object({ flowId: resourceId }))
  const scope = (c: Context<WorkerEnvironment>) => { const { workspaceId, operatorId } = c.get('operatorSession'); return { workspaceId, operatorId, flowId: c.req.param('flowId')! } }
  app.get('/api/app/flows/:flowId/submissions/options', flow, async c => { const s = scope(c); return c.json(await service(c).options(s.workspaceId, s.flowId)) })
  app.post('/api/app/flows/:flowId/submissions/read', flow, validateInput('json', submissionReadSchema), async c => { const s = scope(c); return c.json(await service(c).read(s.workspaceId, s.flowId, c.req.valid('json').responseIds)) })
  app.post('/api/app/flows/:flowId/submissions/statuses', flow, validateInput('json', submissionStatusSchema), async c => { const s = scope(c); return c.json(await service(c).createStatus(s.workspaceId, s.flowId, s.operatorId, c.req.valid('json').name), 201) })
  app.post('/api/app/flows/:flowId/submissions/bulk', flow, validateInput('json', submissionBulkSchema), async c => { const s = scope(c); return c.json(await service(c).bulk(s.workspaceId, s.flowId, s.operatorId, c.req.valid('json'))) })
  app.get('/api/app/flows/:flowId/submissions/:responseId/signed-pdf/:version',
    validateInput('param', z.object({ flowId: resourceId, responseId: resourceId, version: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })),
    async c => {
      const { workspaceId, flowId } = scope(c)
      const { responseId, version } = c.req.valid('param')
      const bytes = await service(c).signedPdf(workspaceId, flowId, responseId, version)
      await recordOperatorAudit(c, 'export.created', { type: 'response', id: responseId }, { export: 'signed-pdf' })
      return new Response(new Uint8Array(bytes), { headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="pencil-signed-submission-v${version}.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      } })
    })
  app.get('/api/app/flows/:flowId/submissions/:responseId', validateInput('param', z.object({ flowId: resourceId, responseId: resourceId })), validateInput('query', z.object({ notesOffset: z.coerce.number().int().min(0).max(200).default(0) })), async c => {
    const s = scope(c); return c.json(await service(c).detail(s.workspaceId, s.flowId, c.req.valid('param').responseId, c.req.valid('query').notesOffset))
  })
}
