import { nativeId as id } from './ids'
import { ToolRefusal } from './refusal'
import type { JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from '../base/agent-door/index.ts'
import type { PencilServices } from '../core/app/services'
import { momentInWords } from '../core/shared/timeZone'
import { followUpClass, reminderTool } from '../core/features/distribution/follow-up-authority'
import { reference, scopedJob } from './audience-tools'
import { reminderMessage, unavailableReasons, type ReminderReview } from '../core/features/distribution/resume-reminders'

type Args = Record<string, unknown>
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const date = { type: 'string', format: 'date-time' }
const version = { type: 'integer', minimum: 1 }
const kind = { enum: ['checkout', 'form'] }
const review = object({ version, kind, expiresAt: date, retryAt: date,
  subject: { const: reminderMessage.subject }, body: { const: reminderMessage.body } },
  ['version', 'kind', 'expiresAt', 'subject', 'body'])
const ids = { flowId: id, revisionId: id, requestId: id }
const item = object({ ...ids, kind, version, requestedAt: date, expiresAt: date, attemptedAt: nullable(date), scheduledFor: nullable(date), retryAt: nullable(date),
  progress: { enum: ['unfinished', 'completed', 'paid', 'withdrawn', 'expired', 'unavailable', 'suppressed'] },
  delivery: { enum: ['requested', 'queued', 'cancelled', 'unknown', 'accepted', 'rejected', 'rate_limited'] },
  endedAt: nullable(date), unavailableReason: nullable({ enum: unavailableReasons }),
  reason: nullable({ type: 'string' }), dependency: nullable({ type: 'string' }), review: nullable(review) })

export function resumeTools(services: PencilServices, operator: (ctx: ToolContext) => Promise<{ workspaceId: string; role: string }>,
  native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const reminders = services.resumeReminders
  const scope = async (args: Args, ctx: ToolContext) => {
    const person = await operator(ctx)
    return { workspaceId: person.workspaceId, manager: await reminders.manager(person.workspaceId, ctx.person.id, ctx),
      includeCheckout: person.role === 'owner' && ctx.scopes.includes('pencil.payments.read'),
      flowId: String(args.flowId), revisionId: String(args.revisionId), requestId: String(args.requestId) }
  }
  const read = (args: Args, ctx: ToolContext) => native(async () => reminders.read(await scope(args, ctx)))
  const common = { clauses: ['PART-002', 'DIST-004'], untrusted: true }
  return [
    { ...common, name: 'pencil.flows.resume_requests', title: 'List voluntary reminder requests',
      description: 'Page explicit requests only. Optionally provide revisionId and the original scoped invitation reference together. Never infer identity or private saves. Check unavailableReason and endedAt separately from the delivery reason. Checkout requests also require the owner and pencil.payments.read. Pass next as after. Only a current review permits send_resume_reminder. Check progress separately from delivery. Accepted means mail service acceptance only. For rate_limited, read again at retryAt before expiry and use only a fresh review and key. Never retry unknown, accepted or rejected mail.',
      readOnly: true, scope: 'pencil.audience.read', classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
      inputSchema: object({ flowId: id, after: id, revisionId: id, reference }, ['flowId']), outputSchema: object({ items: { type: 'array', items: item }, next: nullable(id) }),
      target: async args => ({ kind: 'flow', id: String(args.flowId) }),
      run: (args, ctx) => native(async () => {
        if (Boolean(args.reference) !== Boolean(args.revisionId)) throw new ToolRefusal('invalid_arguments')
        const current = await scope(args, ctx)
        const selection = args.reference ? { sponsor: ctx.person.id,
          job: await scopedJob(services, ctx, current.workspaceId, current.flowId, current.revisionId, String(args.reference)) } : undefined
        return { result: await reminders.list(current, args.after as string | undefined, selection) }
      }) },
    { ...common, name: reminderTool, title: 'Queue one requested reminder',
      description: 'Copy the IDs and review from resume_requests. Checkout also requires the owner and pencil.payments.read. Company external policy applies. The timer rechecks permission and sends only during sending hours. Read resume_requests again for the outcome.',
      readOnly: false, scope: 'pencil.audience.write', classes: ['external'],
      inputSchema: object({ ...ids, review }), outputSchema: item,
      target: async (args, ctx) => ({ kind: 'resume-request', id: (await read(args, ctx)).requestId }),
      revision: async (args, ctx) => (await read(args, ctx)).version,
      classify: async (args, ctx, completed) => {
        const current = await read(args, ctx)
        const review = args.review as ReminderReview
        if (!completed && (!current.review || current.review.retryAt !== review.retryAt ||
          Object.entries(current.review).some(([key, value]) => (args.review as Args)[key] !== value))) {
          throw new ToolRefusal('reminder_ineligible', 'Refresh the requested reminders.')
        }
        return [followUpClass]
      },
      summary: (args, ctx) => native(async () => {
        const proposal = args.review as ReminderReview, { workspaceId } = await operator(ctx)
        const { title } = await services.reporting.requireFlow(workspaceId, String(args.flowId)), { timeZone } = await services.workspace.getSettings(workspaceId)
        return { target: { id: String(args.requestId), name: 'Requested ' + proposal.kind + ' reminder' },
          items: [`Form: ${title}`, `Revision ${args.revisionId}. One email to the original invitation mailbox before ${momentInWords(proposal.expiresAt, timeZone)}.`,
            ...(proposal.retryAt ? [`The mail service temporarily refused this reminder. Retry the same link from ${momentInWords(proposal.retryAt, timeZone)}.`] : []),
            proposal.subject, proposal.body, 'Pencil adds the agent and sponsor names, private continuation and opt-out links.'] }
      }),
      run: (args, ctx) => native(async () => ({ result: await reminders.queue(await scope(args, ctx), args.review as ReminderReview, {
        ...ctx.actor, operationId: ctx.operationId, approvers: ctx.approvers, idempotencyKey: ctx.idempotencyKey,
        consent: ctx.consent, clientId: ctx.clientId,
      }), resources: [{ uri: `pencil://flows/${args.flowId}`, name: `Pencil form ${args.flowId}` }] })) },
  ]
}
