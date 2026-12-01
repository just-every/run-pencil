import { quizReport } from './quizReport'
import { recordOperatorAudit } from '../audit'
import { reportTrends } from './trends'
import { ValidationError } from '../../shared/errors'
import downloadWorker from './download-worker.js?raw'
import { textPage } from './textPage'
import { startExport, exportPart, exportFormats } from './export'
import { crosstab } from './crosstab'
import { dimensionPattern } from './crosstabDimensions'
import { z } from 'zod'
import { validateInput as zValidator, resourceId } from '../../shared/validation'
import type { Hono } from 'hono'
import type { WorkerEnvironment } from '../../app/environment'
import type { RequestServices } from '../../app/request-context'
import { ledgerFilterSchema as filter } from './filter'
import { deviceReport } from './devices'
const textInput = z.object({ revisionId: resourceId, questionId: resourceId, search: z.string().max(5000).default(''), cursor: z.string().max(16000).optional() })
const encodedFilter = z.string().max(100000).transform((value, context) => {
  try { return JSON.parse(value) as unknown }
  catch { context.addIssue({ code: 'custom', message: 'Choose a valid response filter.' }); return z.NEVER }
}).pipe(filter)
export function registerReportingRoutes(app: Hono<WorkerEnvironment>, services: RequestServices) {
  app.get('/api/app/flows/:flowId/devices', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', filter), async context => context.json(await deviceReport(context.get('platform').databaseBinding, context.get('operatorSession').workspaceId, context.req.param('flowId'), context.req.valid('query'))))
  app.get('/api/app/flows/:flowId/trends', zValidator('param', z.object({flowId:resourceId})), zValidator('query', z.object({
    stepId: resourceId, metric:z.enum(['score','share']), unit:z.enum(['day','week','month','quarter','occurrence']), minimum:z.coerce.number().int().min(1).max(1000000).default(5),
    from:z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to:z.string().regex(/^\d{4}-\d{2}-\d{2}$/), shareValue:z.string().max(15000).optional(), collectorId:resourceId.optional(),revisionId:resourceId.optional(),
  })), async context => {
    const {stepId,shareValue:encoded,collectorId,revisionId,...input}=context.req.valid('query')
    let shareValue: string|number|boolean|undefined
    if(encoded!==undefined) {
      let value:unknown
      try{value=JSON.parse(encoded)}catch{throw new ValidationError('Choose a valid answer to chart.')}
      if(!['string','number','boolean'].includes(typeof value))throw new ValidationError('Choose a text, numeric or boolean answer to chart.')
      shareValue=value as string|number|boolean
    }
    return context.json(await reportTrends({db:context.get('platform').databaseBinding,workspaceId:context.get('operatorSession').workspaceId,flowId:context.req.param('flowId'),stableStepId:stepId,cutoff:new Date().toISOString(),filter:{collectorId,revisionId},shareValue,...input}))
  })
  app.get('/api/app/flows/:flowId/quiz-report', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', filter.extend({ revisionId: resourceId })), async context => {
    const { revisionId, ...selected } = context.req.valid('query')
    return context.json(await quizReport(context.get('platform').databaseBinding, context.get('operatorSession').workspaceId, context.req.param('flowId'), revisionId, selected))
  })
  app.get('/api/app/flows/:flowId/crosstab', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', filter.extend({ revisionId: resourceId, rows: z.string().regex(dimensionPattern), columns: z.string().regex(dimensionPattern) })), async context => {
    const { revisionId, rows, columns, ...selected } = context.req.valid('query')
    return context.json(await crosstab(context.get('platform').databaseBinding, { workspaceId: context.get('operatorSession').workspaceId, flowId: context.req.param('flowId'), revisionId, rows, columns, filter: selected }))
  })
  app.get('/api/app/flows/:flowId/ledger', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', filter), async (context) => {
    return context.json(await services(context).reporting.ledger(context.get('operatorSession').workspaceId, context.req.param('flowId'), context.req.valid('query')))
  })
  app.get('/api/app/flows/:flowId/questions', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', filter), async (context) => {
    const selected = context.req.valid('query')
    return context.json(await services(context).reporting.questions(context.get('operatorSession').workspaceId, context.req.param('flowId'), selected.revisionId, selected))
  })
  app.get('/api/app/flows/:flowId/questions/compare', zValidator('param', z.object({ flowId: resourceId })), zValidator('query',z.object({offset:z.coerce.number().int().min(0).max(99).default(0)})), async (context) => {
    return context.json(await services(context).reporting.compareRevisions(context.get('operatorSession').workspaceId, context.req.param('flowId'),context.req.valid('query').offset))
  })
  app.get('/api/app/flows/:flowId/questions/text', zValidator('param', z.object({ flowId: resourceId })), zValidator('query', textInput.extend({ filter: encodedFilter.optional(), countOnly: z.enum(['true','false']).transform(value=>value === 'true').optional() })), async context => {
    const session = context.get('operatorSession')
    return context.json(await textPage(context.get('platform').databaseBinding,context.get('platform').configuration.sessionSecret,{workspaceId:session.workspaceId,sessionId:session.id,flowId:context.req.param('flowId')},context.req.valid('query'),context.req.raw.signal))
  })
  app.post('/api/app/flows/:flowId/questions/text', zValidator('param', z.object({ flowId: resourceId })), zValidator('json', textInput.extend({ filter: filter.optional(), countOnly: z.boolean().optional() })), async context => {
    const session = context.get('operatorSession')
    return context.json(await textPage(context.get('platform').databaseBinding,context.get('platform').configuration.sessionSecret,{workspaceId:session.workspaceId,sessionId:session.id,flowId:context.req.param('flowId')},context.req.valid('json'),context.req.raw.signal))
  })
  app.get('/api/app/export-worker.js', context => new Response(downloadWorker, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Service-Worker-Allowed': '/app/exports/', 'Cache-Control':'no-store' } }))
  app.get('/api/app/flows/:flowId/responses/export/start', zValidator('param', z.object({flowId:resourceId})), zValidator('query',filter.extend({format:z.enum(exportFormats),includeAutomatedExclusions:z.enum(['true','false']).transform(value=>value==='true').default(false)})), async context => {
    const session = context.get('operatorSession')
    const {format,includeAutomatedExclusions,...selected} = context.req.valid('query')
    const started = await startExport(context.get('platform').databaseBinding,context.get('platform').configuration.sessionSecret,{workspaceId:session.workspaceId,sessionId:session.id,flowId:context.req.param('flowId')},selected,format,context.req.raw.signal,includeAutomatedExclusions)
    await recordOperatorAudit(context,'export.created',{type:'flow',id:context.req.param('flowId')},{export:'responses'})
    return context.json(started)
  })
  app.post('/api/app/flows/:flowId/responses/export/start', zValidator('param', z.object({flowId:resourceId})), zValidator('json',filter.extend({format:z.enum(exportFormats),includeAutomatedExclusions:z.boolean().default(false)})), async context => {
    const session = context.get('operatorSession')
    const {format,includeAutomatedExclusions,...selected} = context.req.valid('json')
    const started = await startExport(context.get('platform').databaseBinding,context.get('platform').configuration.sessionSecret,{workspaceId:session.workspaceId,sessionId:session.id,flowId:context.req.param('flowId')},selected,format,context.req.raw.signal,includeAutomatedExclusions)
    await recordOperatorAudit(context,'export.created',{type:'flow',id:context.req.param('flowId')},{export:'responses'})
    return context.json(started)
  })
  app.get('/api/app/flows/:flowId/responses/export', zValidator('param', z.object({flowId:resourceId})), zValidator('query',z.object({token:z.string().min(1).max(65536)})), async context => {
    const session = context.get('operatorSession')
    const part = await exportPart(context.get('platform').databaseBinding,context.get('platform').configuration.sessionSecret,{workspaceId:session.workspaceId,sessionId:session.id,flowId:context.req.param('flowId')},context.req.valid('query').token,context.req.raw.signal)
    return new Response(part.stream,{headers:{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Export-Written':String(part.written),...(part.nextToken ? {'X-Export-Next':part.nextToken} : {})}})
  })
  app.post('/api/app/flows/:flowId/responses/export', zValidator('param', z.object({flowId:resourceId})), zValidator('json',z.object({token:z.string().min(1).max(65536)})), async context => {
    const session = context.get('operatorSession')
    const part = await exportPart(context.get('platform').databaseBinding,context.get('platform').configuration.sessionSecret,{workspaceId:session.workspaceId,sessionId:session.id,flowId:context.req.param('flowId')},context.req.valid('json').token,context.req.raw.signal)
    return new Response(part.stream,{headers:{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Export-Written':String(part.written),...(part.nextToken ? {'X-Export-Next':part.nextToken} : {})}})
  })
}
