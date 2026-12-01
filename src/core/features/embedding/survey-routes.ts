import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { ForbiddenError } from '../../shared/errors'
import { resourceId, validateInput } from '../../shared/validation'
import { surveySettings, surveyTrigger, surveyWorkspaceId, surveyWorkspaceSettings } from './survey-model'
import { SurveyRepository } from './survey-repository'
import { surveySdk } from './survey-sdk'
import { triggeredSurvey } from './survey-service'

export function registerSurveyRoutes(app: Hono<WorkerEnvironment>) {
  const surveyPath = '/api/app/flows/:flowId/targeted-survey'
  const settingsPath = '/api/app/surveys/settings'
  const triggerPath = '/api/public/surveys/:workspaceId/trigger'
  const flowId = validateInput('param', z.object({ flowId: resourceId }))
  const workspaceId = validateInput('param', z.object({ workspaceId: surveyWorkspaceId }))
  const repository = (c: Context<WorkerEnvironment>) => new SurveyRepository(c.get('platform').databaseBinding)

  app.get(surveyPath, flowId, async c => c.json(await repository(c).survey(c.get('operatorSession').workspaceId, c.req.param('flowId'))))
  app.put(surveyPath, flowId, validateInput('json', surveySettings), async c =>
    c.json(await repository(c).saveSurvey(c.get('operatorSession').workspaceId, c.req.param('flowId'), c.req.valid('json'))))

  app.get(settingsPath, async c => {
    const workspaceId = c.get('operatorSession').workspaceId
    return c.json({ workspaceId, ...await repository(c).workspace(workspaceId) })
  })
  app.put(settingsPath, validateInput('json', surveyWorkspaceSettings), async c => {
    const workspaceId = c.get('operatorSession').workspaceId
    return c.json({ workspaceId, ...await repository(c).saveWorkspace(workspaceId, c.req.valid('json')) })
  })

  app.get('/survey.js', validateInput('query', z.object({ workspace: surveyWorkspaceId }).strict()), async c => {
    const { workspace } = c.req.valid('query')
    let host: string | undefined
    try { host = new URL(c.req.header('Referer') ?? '').origin } catch { /* missing referrer fails closed */ }
    if (!host || !await repository(c).hostAllowed(workspace, host)) throw new ForbiddenError('This host is not allowed to embed surveys.')
    return c.body(surveySdk(c.get('platform').configuration.appOrigin, host, workspace), 200, {
      'Content-Type': 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store', Vary: 'Referer',
    })
  })

  app.use(triggerPath, async (c, next) => {
    const origin = c.req.header('Origin')
    if (!origin || origin === 'null' || !surveyWorkspaceId.safeParse(c.req.param('workspaceId')).success ||
        !await repository(c).hostAllowed(c.req.param('workspaceId')!, origin)) throw new ForbiddenError('This host is not allowed to embed surveys.')
    c.header('Access-Control-Allow-Origin', origin)
    c.header('Vary', 'Origin')
    c.header('Cache-Control', 'no-store')
    if (c.req.method === 'OPTIONS') return c.body(null, 204, {
      'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
    })
    await next()
  })
  app.post(triggerPath, workspaceId, bodyLimit({ maxSize: 40_000, onError: c => c.json({ error: 'VALIDATION_ERROR', message: 'Survey trigger is too large.' }, 413) }),
    validateInput('json', surveyTrigger), async c => {
      const { appOrigin, sessionSecret } = c.get('platform').configuration
      const result = await triggeredSurvey(repository(c), c.get('services'),
        { workspaceId: c.req.param('workspaceId'), origin: c.req.header('Origin')!, audience: appOrigin }, sessionSecret, c.req.valid('json'))
      return result ? c.json(result) : c.body(null, 204)
    })
}
