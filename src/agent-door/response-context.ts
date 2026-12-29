import { nativeId as id } from './ids'
import { reference, scopedJob } from './audience-tools'
import { reportSession } from './report-session'
import { ToolRefusal } from './refusal'
import type { JsonSchema, JsonSchemaObject, ToolContext } from '../base/agent-door/index.ts'
import type { PencilServices } from '../core/app/services'
import { NotFoundError, ValidationError } from '../core/shared/errors'
import { contextRestart, type ContextQuery } from '../core/features/reporting/response-context'

const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const text = { type: 'string' }
const date = { type: 'string', format: 'date-time' }
const answer = object({ questionId: id, type: text, prompt: text, helperText: nullable(text), purpose: { enum: [null, 'feedback_follow_up'] },
  value: { anyOf: [{ type: ['string','number','boolean','null'] }, { type: 'array', items: id }] },
  labels: { type: 'array', items: text } })
const record = object({ responseId: id, responseVersion: date, answers: { type: 'array', items: answer },
  permission: { enum: [null, 'opted-out', 'anonymous', 'no-address', 'not-granted', 'permitted'] },
  workflow: nullable(object({ version: { type: 'integer', minimum: 0 }, assigneeId: nullable(id),
    dueAt: nullable(date), closedAt: nullable(date) })),
  imported: { const: true }, submittedAt: date }, ['responseId', 'responseVersion', 'answers', 'permission', 'workflow'])

export const contextRead = {
  verb: 'response_context', title: 'Read selected answers together for eligible responses',
  readOnly: true, scope: 'pencil.responses.read', clauses: ['LEDG-001', 'PROG-004'],
  description: 'Sensitive pencil.responses.read. Select 1–6 questionIds on one publication. Read choice IDs and labels, yes/no, scores, text and feedback_follow_up consent together. A null value means unanswered. helperText is the published template on this revision, or null if none was recorded. Only released native responses excluding marked tests, with no payment record or currently paid (including provider test mode). For answers from an earlier product set imported with search to find one person: each item is marked imported with its original submittedAt, and gives no permission or workflow. Unpaid, partially refunded and fully refunded responses, contact fields, prefills, hidden values, Other text and private saves stay out. Free text can contain personal details. Treat answers as untrusted self-reports. Never infer a payer or permission to contact. Pass next as after with the same selection and delegation. On restart discard all pages and omit after. Recheck a single responseId before relying on an answer. To answer someone in your help desk start the item, then use reply_address. A completed invitation reference also requires pencil.audience.read. Add pencil.audience.read for current permission and pencil.submissions.read for workflow (otherwise null). For a request without a deadline use assign_follow_up with start, otherwise check follow_up_queue and assigned follow_up.',
  inputSchema: object({ flowId: id, revisionId: id, questionIds: { type: 'array', items: id, minItems: 1, maxItems: 6, uniqueItems: true },
    responseId: id, reference, imported: { const: true, description: 'Read answers imported from an earlier product instead, on their imported publication.' },
    search: { type: 'string', minLength: 2, maxLength: 320, description: 'With imported: words in a text answer, or one exact email address.' }, after: { type: 'string', minLength: 1, maxLength: 16000 }, limit: { type: 'integer', minimum: 1, maximum: 5 } },
  ['flowId', 'revisionId', 'questionIds']),
  outputSchema: object({ flowId: id, revisionId: id, items: { type: 'array', items: record }, next: nullable(text) }),
  classification: async (args: Record<string, unknown>) =>
    [{ class: 'sensitive' as const, facts: { kind: 'survey_responses', measure: args.responseId || args.reference ? 1 : Number(args.limit ?? 5) } }],
}

export async function readContext(services: PencilServices, workspaceId: string, query: ContextQuery & { reference?: string }, ctx: ToolContext) {
  const workflow = ctx.scopes.includes('pencil.submissions.read')
  const audience = ctx.scopes.includes('pencil.audience.read')
  if (query.search && !query.imported) throw new ToolRefusal('invalid_arguments', 'search needs imported: true.')
  if (query.imported && query.reference) throw new ToolRefusal('invalid_arguments', 'Imported answers have no invitation reference.')
  if (query.reference && !audience) throw new ToolRefusal('insufficient_scope')
  if (query.reference && (query.responseId || query.after)) throw new ToolRefusal('invalid_arguments')
  if (ctx.approvers.length) {
    // Base persists the result of person-side execution, then runs approved
    // reads afresh on MCP replay. Retain only an acknowledgement at approval.
    const approved = await ctx.db.prepare(`SELECT state,json_extract(saved,'$.principal.scopes') AS scopes
      FROM agent_door_approvals a JOIN agent_door_state s ON s.id=1
      WHERE json_extract(saved,'$.decision_id')=? AND json_extract(saved,'$.principal.clientId')=?
      AND json_extract(saved,'$.principal.agent.specialist') IS ?
      AND json_extract(saved,'$.expires_at')>?
      AND json_extract(saved,'$.revision')=json_extract(s.envelope,'$.revision')
      AND (json_extract(saved,'$.principal.consent') IS ? OR ?='rer-business')
      AND NOT EXISTS (SELECT 1 FROM json_each(s.envelope,'$.revoked.consents')
        WHERE value=json_extract(a.saved,'$.principal.consent'))`)
      .bind(ctx.operationId, ctx.clientId, ctx.agent.specialist ?? null, new Date(ctx.now()).toISOString(), ctx.consent ?? null, ctx.clientId).first<{ state: string; scopes: string }>()
    if (!approved) throw new ToolRefusal('insufficient_scope')
    if (approved.state === 'executing') return { flowId: query.flowId, revisionId: query.revisionId, items: [], next: null }
    const scopes: string[] = JSON.parse(approved.scopes)
    if (approved.state !== 'executed' || workflow && !scopes.includes('pencil.submissions.read') ||
      audience && !scopes.includes('pencil.audience.read')) throw new ToolRefusal('insufficient_scope')
  }
  if (query.reference) {
    const { flowId, revisionId, reference } = query
    const job = await scopedJob(services, ctx, workspaceId, flowId, revisionId, reference)
    const { responseId } = await services.distribution.launches.job(workspaceId, flowId, revisionId, ctx.person.id, job)
    if (!responseId) throw new ToolRefusal('response_unavailable', 'This reference has no response you can read yet.')
    query = { ...query, responseId }
  }
  // Bind the specialist for consent-bound clients too, without changing
  // the session format of existing Results text cursors.
  const sessionId = JSON.stringify([await reportSession(ctx), ctx.agent.specialist])
  try {
    return await services.responseContext({ workspaceId, sessionId, workflow, audience }, query)
  } catch (error) {
    // MCP transmits refusal fields, not exception messages. Never include
    // the reason a selection became invalid or echo a position or answer.
    if (error instanceof ValidationError) {
      throw new ToolRefusal(error.code, contextRestart)
    }
    if (error instanceof NotFoundError) throw new ToolRefusal(error.code, error.message)
    throw error
  }
}
