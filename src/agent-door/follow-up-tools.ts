import { nativeId as id } from './ids'
import type { JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from '../base/agent-door/types.ts'
import { ToolRefusal } from './refusal'
import { paymentAccess } from './payment-attempt'
import type { PencilServices } from '../core/app/services'
import { momentInWords } from '../core/shared/timeZone'
import { followUpMessage, type SupportTicket } from '../core/features/submissions'
import { followUpClass } from '../core/features/distribution/follow-up-authority'
import type { Review } from '../core/features/distribution/follow-up-email'

type Args = Record<string, unknown>
type Operator = { id: string; workspaceId: string }
const object = (properties: Record<string, JsonSchema>): JsonSchemaObject =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const ids = { flowId: id, revisionId: id, responseId: id }
const version = { type: 'integer', minimum: 1 }
const date = { type: 'string', format: 'date-time' }
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const review = object({ contactId: id, contactVersion: date, responseVersion: date, version, dueAt: date,
  subject: { const: followUpMessage.subject }, body: { const: followUpMessage.body } })
const ticketId = { type: 'string', pattern: '^[^\\s@]{1,100}$' }
const ticket = object({ id: ticketId, url: nullable({ type: 'string', pattern: '^https://[^\\s@]{1,500}$' }) })
const outputSchema = object({
  responseId: id, inbox: { type: 'string', format: 'uri-reference' }, version, dueAt: date, closedAt: nullable(date), contactedAt: nullable(date), confirmed: { type: 'boolean' },
  permission: { enum: ['opted-out', 'anonymous', 'no-address', 'not-granted', 'permitted'] },
  delivery: { enum: [null, 'queued', 'handoff', 'cancelled', 'unknown', 'accepted', 'rejected'] },
  deliveryAt: nullable(date), scheduledFor: nullable(date), reason: nullable({ type: 'string' }),
  reviewBlocker: nullable({ enum: ['closed', 'contact-recorded', 'support-ticket', 'form-unavailable', 'deadline-passed', 'opted-out',
    'anonymous', 'no-address', 'not-granted', 'no-email-invitation', 'invitation-unavailable', 'queued', 'unknown', 'accepted', 'rejected'] }),
  nextAction: { enum: ['done', 'wait', 'reconcile-without-resending', 'check_support_ticket', 'close_follow_up', 'operator-handoff', 'send_follow_up'] },
  supportTicket: nullable(ticket),
  recordedOutcome: nullable({ type: 'string' }),
  dependency: nullable({ type: 'string' }), review: nullable(review),
})
const scope = (args: Args, person: Operator, ctx: ToolContext) => ({
  includeNonEmail: ctx.scopes.includes('pencil.submissions.read'), workspaceId: person.workspaceId, operatorId: person.id,
  flowId: String(args.flowId), revisionId: String(args.revisionId), responseId: String(args.responseId) })
const actor = (ctx: ToolContext) => ({ ...ctx.actor, operationId: ctx.operationId, approvers: ctx.approvers })
const clauses = ['PROG-004', 'AUD-006']
export const replyAddressTool = 'pencil.flows.reply_address', ticketTool = 'pencil.flows.record_support_ticket'
/** Its own grant: no existing response, submission or audience grant reads an address. */
export const replyAddressScope = 'pencil.addresses.read'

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
    summary: (args: Args, ctx: ToolContext) => native(async () => {
      const { workspaceId } = await operator(ctx)
      return followUpSummary(args, await services.reporting.requireFlow(workspaceId, String(args.flowId)), (await services.workspace.getSettings(workspaceId)).timeZone)
    }),
  }
  const receipt = (args: Args, result: Awaited<ReturnType<typeof read>>) => ({ result,
    resources: [{ uri: `pencil://flows/${args.flowId}`, name: `Pencil form ${args.flowId}` }] })
  return [
    { ...base, name: 'pencil.flows.follow_up', title: 'Read one assigned follow-up', readOnly: true, scope: 'pencil.audience.read',
      description: 'Use the three IDs from follow_up_queue or replyToResponseId from audience as responseId. Check permission, deadline, reviewBlocker and nextAction. A null review forbids sending. With pencil.submissions.read also inspect assigned non-email work. recordedOutcome returns fixed closure text only. Accepted is unconfirmed. supportTicket means a help desk carries this request: check that ticket, and close here once it is solved there. Recover closed items with follow_up_queue state closed.',
      inputSchema: object(ids), classes: ['standard'],
      classify: () => [{ class: 'standard', facts: { measure: 1 } }],
      run: async (args, ctx) => ({ result: await read(args, ctx) }) },
    { name: replyAddressTool, title: 'Read the reply address for one open request', readOnly: true, scope: replyAddressScope, classes: ['sensitive'], acknowledges: true, clauses: ['LEDG-001', 'PROG-004'], untrusted: true,
      description: 'Current owner delegation with sensitive pencil.addresses.read. For one open follow-up assigned to your sponsor, returns the address the respondent typed in an email question, to open or find their ticket in your help desk. One request only. No list or search. permitted means they accepted the feedback follow-up question. not-asked means the form has no such question: use the address only to answer what they asked. For every other permission addresses is empty: do not contact them or look for another address, and leave it to a person. Anyone can type any address, so it proves no identity. Never reveal earlier tickets or orders because of it. If supportTicket is set, use that ticket and never open another. Otherwise open one ticket with responseId as its reference and idempotency key, then call record_support_ticket with version. Recheck before contact if responseVersion changed.',
      inputSchema: object(ids),
      outputSchema: { type: 'object', anyOf: [object({ status: { const: 'acknowledged' } }), object({ status: { const: 'complete' }, responseId: id, responseVersion: date, version,
        permission: { enum: ['permitted', 'not-asked', 'not-granted', 'opted-out', 'no-address', 'already-emailed', 'closed'] },
        addresses: { type: 'array', items: object({ prompt: nullable({ type: 'string' }), email: { type: 'string' } }) }, supportTicket: nullable(ticket) })] },
      classify: (_args, ctx) => {
        if (ctx.person.role !== 'owner' || ctx.door !== 'mcp' || !ctx.consent) throw new ToolRefusal('forbidden')
        return [{ class: 'sensitive', facts: { measure: 1, kind: 'reply_address' } }]
      },
      run: async (args, ctx) => {
        const person = await operator(ctx)
        const found = await native(() => email.replyAddress(scope(args, person, ctx), paymentAccess(ctx, replyAddressTool, replyAddressScope)))
        return { result: found ? { status: 'complete', ...found } : { status: 'acknowledged' } }
      } },
    { ...write, name: ticketTool, title: 'Record the support ticket that now carries this request',
      description: 'After your help desk confirms the ticket, record its id and https url (or null) with the latest version from reply_address or follow_up. The item stays open and Pencil will send no follow-up email for it. One ticket per item. Recording the same id again changes nothing and another id is refused with the existing one. This opens no ticket, sends nothing and confirms no contact. Later use follow_up_queue: for check_support_ticket read the ticket in the help desk, and once it is solved there call close_follow_up. Non-email work also needs pencil.submissions.read.',
      inputSchema: object({ ...ids, version, ticket }), classes: ['standard'],
      classify: async (args, ctx, completed) => {
        const current = await read(args, ctx)
        if (!completed && current.supportTicket && current.supportTicket.id !== (args.ticket as SupportTicket).id) {
          throw new ToolRefusal('already_with_support', 'This request already has a ticket. Continue there and open no other.', { supportTicket: current.supportTicket })
        }
        return [{ class: 'standard', facts: { measure: 1 } }]
      },
      run: async (args, ctx) => {
        const current = await read(args, ctx)
        return receipt(args, current.supportTicket?.id === (args.ticket as SupportTicket).id ? current : await native(async () =>
          email.recordTicket(scope(args, await operator(ctx), ctx), Number(args.version), args.ticket as SupportTicket, actor(ctx))))
      } },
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
      description: 'Record the observed outcome and close with the latest version from follow_up. Wait for queued attempts. With a supportTicket close only once the help desk shows it solved. Only a person can confirm actual contact in Results. Non-email work also needs pencil.submissions.read.',
      inputSchema: object({ ...ids, version }), classes: ['standard'],
      classify: async (args, ctx) => {
        await read(args, ctx)
        return [{ class: 'standard', facts: { measure: 1 } }]
      },
      run: async (args, ctx) => receipt(args, await native(async () =>
        email.close(scope(args, await operator(ctx), ctx), Number(args.version), actor(ctx)))) },
  ]
}

function followUpSummary(args: Args, form: { title: string }, timeZone: string) {
  const items = [`Form: ${form.title}`, `Published revision: ${args.revisionId}`]
  if (args.review) {
    const proposal = args.review as Review
    items.push(`One email to original contact ${proposal.contactId} (version ${proposal.contactVersion})`,
      `Feedback follow-up only, before ${momentInWords(proposal.dueAt, timeZone)}, during sending hours`,
      `Subject: ${proposal.subject}`, proposal.body)
  } else if (args.ticket) {
    items.push(`Record support ticket ${(args.ticket as SupportTicket).id}. The request stays open and Pencil sends no follow-up email.`)
  } else items.push(`Close workflow version ${args.version} without confirming contact`)
  return { target: { id: String(args.responseId), name: 'Feedback follow-up' }, items }
}
