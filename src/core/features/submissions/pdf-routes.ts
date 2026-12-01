import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { NotFoundError, ValidationError } from '../../shared/errors'
import { resourceId, validateInput } from '../../shared/validation'
import { pdfLayoutSchema, pdfLimits, pdfMappingSchema } from './pdf-input'

const path = '/api/app/flows/:flowId/submissions/:responseId/pdf'
const parameters = validateInput('param', z.object({ flowId: resourceId, responseId: resourceId }))
const noStore = { 'Cache-Control': 'private, no-store' }
const limitBody = (maxSize: number) => bodyLimit({
  maxSize,
  onError: c => c.json({ error: 'VALIDATION_ERROR', message: 'The PDF request exceeds the upload limit.' }, 413),
})

async function pdfSource(context: Context<WorkerEnvironment>, flowId: string, responseId: string) {
  const { workspaceId } = context.get('operatorSession')
  return context.get('services').reporting.releasedSubmission(workspaceId, flowId, responseId)
}

async function uploadedTemplate(context: Context<WorkerEnvironment>) {
  const payload = await context.req.formData().catch(() => { throw new ValidationError('Upload a fillable PDF as a form file.') })
  const files = payload.getAll('template')
  const file = files[0]
  if (files.length !== 1 || typeof file === 'string') throw new ValidationError('Choose one fillable PDF template.')
  if (!file.size || file.size > pdfLimits.templateBytes) throw new ValidationError('Choose a fillable PDF up to 2 MiB.')
  return { bytes: await file.arrayBuffer(), mapping: payload.getAll('mapping') }
}

function download(responseId: string, pdf: Uint8Array) {
  // Historical/imported IDs need not be safe in a filename or header.
  const filename = 'pencil-submission-' + responseId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) + '.pdf'
  return new Response(new Uint8Array(pdf), { headers: {
    ...noStore,
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'X-Content-Type-Options': 'nosniff',
  } })
}

/** Mounted under the operator session and same-origin request middleware. */
export function registerSubmissionPdfRoutes(app: Hono<WorkerEnvironment>) {
  app.get(path, parameters, async context => {
    const { flowId, responseId } = context.req.valid('param')
    const row = await pdfSource(context, flowId, responseId)
    const db = context.get('platform').databaseBinding
    const revision = await db.prepare("SELECT title FROM flow_revisions WHERE id=? AND flow_id=? AND state='published'").bind(row.revisionId, flowId).first<{ title: string }>()
    if (!revision) throw new NotFoundError('This published revision is unavailable.')
    const { renderSubmissionPdf } = await import('./pdf-layout.server')
    return download(responseId, await renderSubmissionPdf(revision.title, row))
  })
  app.post(path + '/layout', parameters, limitBody(pdfLimits.layout * 6 + 100), validateInput('json', pdfLayoutSchema), async context => {
    const { flowId, responseId } = context.req.valid('param')
    const row = await pdfSource(context, flowId, responseId)
    const { layout } = context.req.valid('json')
    const { renderSubmissionPdf } = await import('./pdf-layout.server')
    return download(responseId, await renderSubmissionPdf('Submission', row, layout))
  })
  const templateLimit = limitBody(pdfLimits.templateBytes + 512 * 1024)
  app.post(path + '/fields', parameters, templateLimit, async context => {
    const { flowId, responseId } = context.req.valid('param')
    await pdfSource(context, flowId, responseId)
    const { bytes } = await uploadedTemplate(context)
    const { templateFieldNames } = await import('./pdf-template.server')
    return context.json({ fields: await templateFieldNames(bytes) }, 200, noStore)
  })
  app.post(path + '/template', parameters, templateLimit, async context => {
    const { flowId, responseId } = context.req.valid('param')
    const row = await pdfSource(context, flowId, responseId)
    const { bytes, mapping } = await uploadedTemplate(context)
    let input: unknown
    if (mapping.length === 1 && typeof mapping[0] === 'string') {
      try { input = JSON.parse(mapping[0]) } catch { /* Report the invalid mapping below. */ }
    }
    const parsed = pdfMappingSchema.safeParse(input)
    if (!parsed.success) throw new ValidationError('Map at least one PDF field to a question and use each PDF field once.')
    const { fillSubmissionPdf } = await import('./pdf-template.server')
    return download(responseId, await fillSubmissionPdf(bytes, row, parsed.data))
  })
}
