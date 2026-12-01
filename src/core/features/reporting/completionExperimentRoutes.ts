import type { Hono } from 'hono'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { createDatabase } from '../../platform/db/repository'
import { resourceId, validateInput } from '../../shared/validation'
import { FlowRepository } from '../flows'
import { approveCompletionExperiment, chooseCompletionWinner, completionExperiments } from './completionExperiments'

export function registerCompletionExperimentRoutes(app: Hono<WorkerEnvironment>) {
  const path = '/api/app/flows/:flowId/completion-experiments'
  const flowParam = validateInput('param', z.object({ flowId: resourceId }))
  app.get(path, flowParam, async context => {
    const { databaseBinding } = context.get('platform')
    const flows = new FlowRepository(createDatabase(databaseBinding), databaseBinding)
    return context.json(await completionExperiments(databaseBinding, flows, context.get('operatorSession').workspaceId, context.req.param('flowId')))
  })
  app.post(path, flowParam, validateInput('json', z.object({
    baselineRevisionId: resourceId,
    variantRevisionId: resourceId,
    questionId: resourceId,
    startsPerVariant: z.number().int().min(2).max(10000),
    windowMinutes: z.number().int().min(1).max(1440),
  }).strict()), async context => {
    const { databaseBinding } = context.get('platform')
    const flows = new FlowRepository(createDatabase(databaseBinding), databaseBinding)
    return context.json(await approveCompletionExperiment(databaseBinding, flows, context.get('operatorSession'), context.req.param('flowId'), context.req.valid('json')), 201)
  })
  app.post(path + '/:experimentId/winner',
    validateInput('param', z.object({ flowId: resourceId, experimentId: z.ulid() })),
    validateInput('json', z.object({ revisionId: resourceId }).strict()),
    async context => {
      const { flowId, experimentId } = context.req.valid('param')
      await chooseCompletionWinner(context.get('platform').databaseBinding, context.get('operatorSession'), flowId, experimentId, context.req.valid('json').revisionId)
      return context.body(null, 204)
    })
}
