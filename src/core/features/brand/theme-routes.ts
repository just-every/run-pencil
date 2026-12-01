import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import type { RequestServices } from '../../app/request-context'
import { emptyMutationBody, validateInput } from '../../shared/validation'
import { themeAssetSlots, themeDesignSchema, themeFontMime, themeId, themeImageMime } from '../../shared/formTheme'
import { logoByteLimit } from './logo'

const name = z.string().trim().min(1).max(100)
const base64 = z.string().min(4).max(4 * Math.ceil(logoByteLimit / 3)).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)
const themeInput = z.object({
  name, design: themeDesignSchema,
  image: z.object({ mime: themeImageMime, base64 }).strict().nullable().optional(),
  font: z.object({ mime: themeFontMime, base64 }).strict().nullable().optional(),
}).strict()
const params = validateInput('param', z.object({ id: themeId }))
const limit = bodyLimit({
  maxSize: 1024 * 1024,
  onError: c => c.json({ error: 'VALIDATION_ERROR', message: 'Theme settings exceed the upload limit.' }, 413),
})

export function registerThemeRoutes(app: Hono<WorkerEnvironment>, services: RequestServices) {
  const path = '/api/app/brand/themes'
  app.get(path, async c => c.json(await services(c).themes.list(c.get('operatorSession').workspaceId)))
  app.post(path, limit, validateInput('json', themeInput), async c => {
    return c.json(await services(c).themes.save(c.get('operatorSession').workspaceId, c.req.valid('json')), 201)
  })
  app.get(`${path}/:id`, params, async c => {
    return c.json(await services(c).themes.get(c.get('operatorSession').workspaceId, c.req.valid('param').id))
  })
  app.put(`${path}/:id`, params, limit, validateInput('json', themeInput.extend({ version: z.number().int().nonnegative() })), async c => {
    const { version, ...input } = c.req.valid('json')
    return c.json(await services(c).themes.save(c.get('operatorSession').workspaceId, input, { id: c.req.valid('param').id, version }))
  })
  app.post(`${path}/:id/duplicate`, params, validateInput('json', z.object({ name }).strict()), async c => {
    return c.json(await services(c).themes.duplicate(c.get('operatorSession').workspaceId, c.req.valid('param').id, c.req.valid('json').name), 201)
  })
  app.delete(`${path}/:id`, params, emptyMutationBody, async c => {
    const { workspaceId, operatorId } = c.get('operatorSession')
    await services(c).themes.remove(workspaceId, operatorId, c.req.valid('param').id)
    return c.body(null, 204)
  })
  app.get(`${path}/:id/:slot`, validateInput('param', z.object({ id: themeId, slot: z.enum(themeAssetSlots) })), async c => {
    const { id, slot } = c.req.valid('param')
    return services(c).themes.draftAsset(c.get('operatorSession').workspaceId, id, slot)
  })
  app.get('/api/public/brand/themes/:revisionId/:slot',
    validateInput('param', z.object({ revisionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), slot: z.enum(themeAssetSlots) })), async c => {
      const { revisionId, slot } = c.req.valid('param')
      return services(c).themes.publishedAsset(revisionId, slot)
    })
}
