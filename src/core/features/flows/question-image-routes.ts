import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { NotFoundError, ValidationError } from '../../shared/errors'
import { publicQuestionImagePath, questionImageKey, questionImageLimits } from '../../shared/questionImages'
import { resourceId, validateInput } from '../../shared/validation'
import { verifyQuestionImageUrl } from './question-image-delivery'

const keyQuery = z.object({ key: z.string().regex(questionImageKey) }).strict()

export function registerQuestionImageRoutes(app: Hono<WorkerEnvironment>) {
  app.post('/api/app/flows/:flowId/question-images', validateInput('param', z.object({ flowId: resourceId })),
    bodyLimit({ maxSize: questionImageLimits.bytes, onError: c => c.json({ error: 'VALIDATION_ERROR', message: 'The image exceeds the upload limit.' }, 413) }),
    async c => {
      const { workspaceId } = c.get('operatorSession')
      const { flowId } = c.req.valid('param')
      const { flows, questionImages } = c.get('services')
      const draft = await flows.getBuilderDraft(workspaceId, flowId)
      if (draft.flow.status === 'archived') throw new ValidationError('Duplicate an archived flow to add question images.')
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      return c.json(await questionImages.upload(workspaceId, flowId, bytes, c.req.header('Content-Type') ?? ''), 201)
    })
  app.get('/api/app/question-images', validateInput('query', keyQuery), c =>
    c.get('services').questionImages.read(c.req.valid('query').key, c.get('operatorSession').workspaceId))
  app.get(publicQuestionImagePath, validateInput('query', keyQuery.extend({
    expires: z.string().regex(/^\d{13}$/).transform(Number),
    signature: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })), async c => {
    const { key, expires, signature } = c.req.valid('query')
    if (!await verifyQuestionImageUrl(key, expires, signature, c.get('platform').configuration.sessionSecret)) {
      throw new NotFoundError('This question image is unavailable.')
    }
    return c.get('services').questionImages.read(key)
  })
}
