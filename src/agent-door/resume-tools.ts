import { ToolRefusal, type JsonSchema, type JsonSchemaObject, type ToolContext, type ToolDefinition } from '../base/agent-door/index.ts'
import type { PencilServices } from '../core/app/services'
import { followUpClass, reminderTool } from '../core/features/distribution/follow-up-authority'
import { reminderMessage, type ReminderReview } from '../core/features/distribution/resume-reminders'

type Args = Record<string, unknown>
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const id = { type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' }
const date = { type: 'string', format: 'date-time' }
const version = { type: 'integer', minimum: 1 }
const kind = { enum: ['checkout', 'form'] }
const review = object({ version, kind, expiresAt: date, subject: { const: reminderMessage.subject }, body: { const: reminderMessage.body } })
const ids = { flowId: id, revisionId: id, requestId: id }
const item = object({ ...ids, kind, version, requestedAt: date, expiresAt: date, attemptedAt: nullable(date), scheduledFor: nullable(date),
  progress: { enum: ['unfinished', 'completed', 'paid', 'withdrawn', 'expired', 'unavailable', 'suppressed'] },
  delivery: { enum: ['requested', 'queued', 'cancelled', 'unknown', 'accepted', 'rejected'] },
  reason: nullable({ type: 'string' }), dependency: nullable({ type: 'string' }), review: nullable(review) })

export function resumeTools(services: PencilServices, operator: (ctx: ToolContext) => Promise<{ workspaceId: string; role: string }>,
  native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const reminders = services.resumeReminders
  const scope = async (args: Args, ctx: ToolContext) => {
    const person = await operator(ctx)
    return { workspaceId: person.workspaceId, includeCheckout: person.role === 'owner' && ctx.scopes.includes('pencil.payments.read'),
      flowId: String(args.flowId), revisionId: String(args.revisionId), requestId: String(args.requestId) }
  }
  const read = (args: Args, ctx: ToolContext) => native(async () => reminders.read(await scope(args, ctx)))
  const common = { clauses: ['PART-002', 'DIST-004'], untrusted: true }
  return [
    { ...common, name: 'pencil.flows.resume_requests', title: 'List voluntary reminder requests',
      description: 'Page explicit requests only. Checkout requests also require the owner and pencil.payments.read. Pass next as after. Only a current review permits send_resume_reminder. Check progress separately from delivery. Accepted means mail service acceptance only. Never retry unknown mail.',
      readOnly: true, scope: 'pencil.audience.read', classes: ['standard'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
      inputSchema: object({ flowId: id, after: id }, ['flowId']), outputSchema: object({ items: { type: 'array', items: item }, next: nullable(id) }),
      target: async args => ({ kind: 'flow', id: String(args.flowId) }),
      run: (args, ctx) => native(async () => {
        const { workspaceId, flowId, includeCheckout } = await scope(args, ctx)
        return { result: await reminders.list(workspaceId, flowId, includeCheckout, args.after as string | undefined) }
      }) },
    { ...common, name: reminderTool, title: 'Queue one requested reminder',
      description: 'Copy the IDs and review from resume_requests. Checkout also requires the owner and pencil.payments.read. Company external policy applies. The timer rechecks permission and sends only during sending hours. Read resume_requests again for the outcome.',
      readOnly: false, scope: 'pencil.audience.write', classes: ['external'],
      inputSchema: object({ ...ids, review }), outputSchema: item,
      target: async (args, ctx) => ({ kind: 'resume-request', id: (await read(args, ctx)).requestId }),
      revision: async (args, ctx) => (await read(args, ctx)).version,
      classify: async (args, ctx, completed) => {
        const current = await read(args, ctx)
        if (!completed && (!current.review || Object.entries(current.review).some(([key, value]) => (args.review as Args)[key] !== value))) {
          throw new ToolRefusal('reminder_ineligible', 'Refresh the requested reminders.')
        }
        return [followUpClass]
      },
      summary: args => {
        const proposal = args.review as ReminderReview
        return { target: { id: String(args.requestId), name: 'Requested ' + proposal.kind + ' reminder' },
          items: [`Revision ${args.revisionId}. One email to the original invitation mailbox before ${proposal.expiresAt}.`,
            proposal.subject, proposal.body, 'Pencil adds the agent and sponsor names, private continuation and opt-out links.'] }
      },
      run: (args, ctx) => native(async () => ({ result: await reminders.queue(await scope(args, ctx), args.review as ReminderReview, {
        ...ctx.actor, operationId: ctx.operationId, approvers: ctx.approvers, idempotencyKey: ctx.idempotencyKey,
        consent: ctx.consent, clientId: ctx.clientId,
      }), resources: [{ uri: `pencil://flows/${args.flowId}`, name: `Pencil form ${args.flowId}` }] })) },
  ]
}
