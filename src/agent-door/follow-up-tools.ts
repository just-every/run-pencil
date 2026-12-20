import type { JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from '../base/agent-door/types.ts'
import { ToolRefusal } from '../base/agent-door/index.ts'
import type { PencilServices } from '../core/app/services'
import { followUpMessage } from '../core/features/submissions'
import { followUpClass } from '../core/features/distribution/follow-up-authority'
import type { Review } from '../core/features/distribution/follow-up-email'

type Args = Record<string, unknown>
type Operator = { id: string; workspaceId: string }
const object = (properties: Record<string, JsonSchema>): JsonSchemaObject =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const id = { type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' }
const ids = { flowId: id, revisionId: id, responseId: id }
const version = { type: 'integer', minimum: 1 }
const date = { type: 'string', format: 'date-time' }
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const review = object({ contactId: id, contactVersion: date, responseVersion: date, version, dueAt: date,
  subject: { const: followUpMessage.subject }, body: { const: followUpMessage.body } })
const outputSchema = object({
  responseId: id, inbox: { type: 'string', format: 'uri-reference' }, version, dueAt: date, closedAt: nullable(date), contactedAt: nullable(date), confirmed: { type: 'boolean' },
  permission: { enum: ['opted-out', 'anonymous', 'no-address', 'not-granted', 'permitted'] },
  delivery: { enum: [null, 'queued', 'handoff', 'cancelled', 'unknown', 'accepted', 'rejected'] },
  deliveryAt: nullable(date), scheduledFor: nullable(date), reason: nullable({ type: 'string' }),
  reviewBlocker: nullable({ enum: ['closed', 'contact-recorded', 'form-unavailable', 'deadline-passed', 'opted-out',
    'anonymous', 'no-address', 'not-granted', 'no-email-invitation', 'invitation-unavailable', 'queued', 'unknown', 'accepted', 'rejected'] }),
  nextAction: { enum: ['done', 'wait', 'reconcile-without-resending', 'close_follow_up', 'operator-handoff', 'send_follow_up'] },
  recordedOutcome: nullable({ type: 'string' }),
  dependency: nullable({ type: 'string' }), review: nullable(review),
})
const scope = (args: Args, person: Operator, ctx: ToolContext) => ({
  includeNonEmail: ctx.scopes.includes('pencil.submissions.read'), workspaceId: person.workspaceId, operatorId: person.id,
  flowId: String(args.flowId), revisionId: String(args.revisionId), responseId: String(args.responseId) })
const actor = (ctx: ToolContext) => ({ ...ctx.actor, operationId: ctx.operationId, approvers: ctx.approvers })
const clauses = ['PROG-004', 'AUD-006']

export function followUpTools(services: PencilServices, operator: (ctx: ToolContext) => Promise<Operator>,
  native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const email = services.followUpEmail
  const read = (args: Args, ctx: ToolContext) => native(async () => email.read(scope(args, await operator(ctx), ctx)))
  const base = {
    clauses, outputSchema, untrusted: true,
    target: async (args: Args, ctx: ToolContext) => ({ kind: 'response', id: (await read(args, ctx)).responseId }),
  }
  const write = {
    ...base, readOnly: false, scope: 'pencil.audience.write',
    revision: async (args: Args, ctx: ToolContext) => (await read(args, ctx)).version,
    summary: followUpSummary,
  }
  const receipt = (args: Args, result: Awaited<ReturnType<typeof read>>) => ({ result,
    resources: [{ uri: `pencil://flows/${args.flowId}`, name: `Pencil form ${args.flowId}` }] })
  return [
    { ...base, name: 'pencil.flows.follow_up', title: 'Read one assigned follow-up', readOnly: true, scope: 'pencil.audience.read',
      description: 'Use the three IDs from follow_up_queue or replyToResponseId from audience as responseId. Check permission, deadline, reviewBlocker and nextAction. A null review forbids sending. With pencil.submissions.read also inspect assigned non-email work. recordedOutcome returns fixed closure text only. Accepted is unconfirmed. Recover closed items with follow_up_queue state closed.',
      inputSchema: object(ids), classes: ['standard'],
      classify: () => [{ class: 'standard', facts: { measure: 1 } }],
      run: async (args, ctx) => ({ result: await read(args, ctx) }) },
    { ...write, name: 'pencil.flows.send_follow_up', title: 'Request one feedback follow-up email',
      description: 'Pass the exact review from follow_up. Company external policy can allow, log for review, hold for approval or block this request. Queues one email to the original participant during sending hours or leaves a handoff. Read follow_up for the outcome. Never resend unknown mail.',
      inputSchema: object({ ...ids, review }), classes: ['external'],
      classify: async (args, ctx, completed) => {
        const current = await read(args, ctx)
        if (!completed && (!current.review || Object.entries(current.review).some(([key, value]) => (args.review as Args)[key] !== value))) {
          throw new ToolRefusal('follow_up_ineligible', 'Refresh the assigned follow-up before requesting mail.')
        }
        return [followUpClass]
      },
      run: async (args, ctx) => receipt(args, await native(async () =>
        email.request(scope(args, await operator(ctx), ctx), args.review as Review, {
          ...actor(ctx), idempotencyKey: ctx.idempotencyKey, consent: ctx.consent, clientId: ctx.clientId,
        }))) },
    { ...write, name: 'pencil.flows.close_follow_up', title: 'Close one assigned follow-up without claiming confirmed contact',
      description: 'Record the observed outcome and close with the latest version from follow_up. Wait for queued attempts. Only a person can confirm actual contact in Results. Non-email work also needs pencil.submissions.read.',
      inputSchema: object({ ...ids, version }), classes: ['standard'],
      classify: async (args, ctx) => {
        await read(args, ctx)
        return [{ class: 'standard', facts: { measure: 1 } }]
      },
      run: async (args, ctx) => receipt(args, await native(async () =>
        email.close(scope(args, await operator(ctx), ctx), Number(args.version), actor(ctx)))) },
  ]
}

function followUpSummary(args: Args) {
  const items = [`Published revision: ${args.revisionId}`]
  if (args.review) {
    const proposal = args.review as Review
    items.push(`One email to original contact ${proposal.contactId} (version ${proposal.contactVersion})`,
      `Feedback follow-up only, before ${proposal.dueAt}, during sending hours`,
      `Subject: ${proposal.subject}`, proposal.body)
  } else items.push(`Close workflow version ${args.version} without confirming contact`)
  return { target: { id: String(args.responseId), name: 'Feedback follow-up' }, items }
}
