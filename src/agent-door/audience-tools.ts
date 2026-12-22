import type { Recipient } from '../core/features/distribution/invitation-jobs'
import { writerEmail } from './order-tools'
import { ToolRefusal } from './refusal'
import type { JsonSchema, JsonSchemaObject, ToolContext } from '../base/agent-door/types.ts'
import type { PencilServices } from '../core/app/services'

type Args = Record<string, unknown>
const id = { type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' }
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
export const reference = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' }
const flag = { type: 'boolean' }
const count = { type: 'integer', minimum: 0 }
const timestamp = { type: 'string', format: 'date-time' }
const member = object({
  contactId: id, contactVersion: timestamp, eligibleParticipant: flag, canInvite: flag, canRemind: flag, completed: flag,
  delivery: { enum: ['queued', 'sent', 'failed', 'bounced', 'unknown', null] },
  response: { enum: ['not-started', 'started', 'completed', null] },
  reminder: { enum: ['pending', 'sending', 'sent', 'failed', 'unknown', 'cancelled', null] },
  replyToResponseId: { anyOf: [id, { type: 'null' }] }, dueAt: { anyOf: [timestamp, { type: 'null' }] },
})
const jobStatus = object({ revisionId: id, reference,
  delivery: { enum: ['pending','sending','sent','failed','unknown','cancelled'] },
  reminder: { enum: ['pending','sending','sent','failed','unknown','cancelled',null] },
  progress: { enum: ['unfinished','completed','opted-out','unavailable'] } })
export const audienceRead = {
  verb: 'audience', title: 'Read email invitation progress', scope: 'pencil.audience.read', readOnly: true,
  description: 'For a published revision, count email invitations, released completions, eligible new contacts, eligible pending reminders and permitted open feedback follow-ups assigned to your sponsor. Members are opaque IDs only. Incomplete invitations and private saves grant no feedback contact permission. Use replyToResponseId as responseId with pencil.flows.follow_up. Pass next as after for another page of 50. Optional contactId narrows both counts and rows. Alternatively pass the new invitation reference alone with flowId and revisionId to check one job. For completed jobs use response_context with reference and both read scopes.',
  clauses: ['AUD-003', 'AUD-004', 'DIST-004', 'PROG-004'],
  inputSchema: object({ flowId: id, revisionId: id, after: id, contactId: id, reference }, ['flowId', 'revisionId']),
  outputSchema: { type: 'object', anyOf: [jobStatus, object({ revisionId: id, counts: object({ invited: count, sent: count, completed: count,
    eligibleToInvite: count, eligibleParticipants: count, eligibleIncomplete: count, eligibleToRemind: count, needsReply: count }),
    members: { type: 'array', items: member }, next: { anyOf: [id, { type: 'null' }] } })] },
}
export const inviteWrite = {
  verb: 'invite', title: 'Invite one contact by email', scope: 'pencil.audience.write',
  description: 'Send one authorized invitation on the current published revision. For a known contact use canInvite contactId and contactVersion from audience (includes scheduled reminder). For a new mailbox only, provide recipient with email, authorized true for this invitation, reminder true only if authorized, and a fresh random UUID v4 reference. No prefill, matching contact updates or follow-up permission. Keep the same arguments and opaque idempotency key on retry. Check audience by reference.',
  clauses: ['AUD-001', 'AUD-004', 'AUD-005', 'AUD-006', 'DIST-003', 'DIST-004'],
  inputSchema: { ...object({ flowId: id, revisionId: id, contactId: id, contactVersion: timestamp,
    recipient: object({ email: { type: 'string', minLength: 3, maxLength: 320, pattern: '^[ -~]+$', writeOnly: true },
      authorized: { const: true }, reminder: flag, reference }) }, ['flowId','revisionId']),
    oneOf: [{ required: ['contactId','contactVersion'], not: { required: ['recipient'] } },
      { required: ['recipient'], not: { anyOf: [{ required: ['contactId'] }, { required: ['contactVersion'] }] } }] },
  outputSchema: object({ revisionId: id, launchId: id, invited: count, reference }, ['revisionId','launchId','invited']),
}

export const stopWrite = {
  verb: 'stop_email', title: 'Stop email to the person behind a response', scope: 'pencil.audience.write',
  description: 'When someone asks in a form response to get no more email, pass its responseId from response_context. Records their opt-out on the contact with that address, exactly as the link in each invitation does: invitations, reminders, follow-ups and confirmations stop. The address is never shown. stopped false means no contact has it, so Pencil has nobody to invite. Never use it to delete data, and only a person can undo it with renewed consent. This sends nothing.',
  clauses: ['DIST-005'], inputSchema: object({ responseId: id }), outputSchema: object({ responseId: id, stopped: flag }),
}

export async function scopedJob(services: PencilServices, ctx: ToolContext, workspaceId: string, flowId: string, revisionId: string, value: string) {
  const job = await services.distribution.launches.scope(workspaceId, ctx.person.id, ctx, flowId, revisionId, value)
  if (!job) throw new ToolRefusal('insufficient_scope')
  return job
}

export async function audience(services: PencilServices, workspaceId: string, args: Args, ctx: ToolContext) {
  if (!args.reference) return readAudience(services, workspaceId, ctx.person.id, args)
  if (args.after || args.contactId) throw new ToolRefusal('invalid_arguments')
  const flowId = String(args.flowId), revisionId = String(args.revisionId)
  const job = await scopedJob(services, ctx, workspaceId, flowId, revisionId, String(args.reference))
  const { delivery, reminder, progress } = await services.distribution.launches.job(workspaceId, flowId, revisionId, ctx.person.id, job)
  return { revisionId, reference: args.reference, delivery, reminder, progress }
}

function readAudience(services: PencilServices, workspaceId: string, operatorId: string, args: Args) {
  return services.distribution.launches.audience({ workspaceId, operatorId, flowId: String(args.flowId),
    revisionId: String(args.revisionId), contactId: args.contactId as string | undefined, after: args.after as string | undefined })
}

export async function inviteContact(services: PencilServices, workspaceId: string, args: Args, ctx: ToolContext) {
  const { launches, dispatcher } = services.distribution
  if (args.recipient) {
    const recipient = args.recipient as Recipient
    const flowId = String(args.flowId), revisionId = String(args.revisionId)
    const { job } = await scopedJob(services, ctx, workspaceId, flowId, revisionId, recipient.reference)
    const request = { recipient, job, actor: { ...ctx.actor, approvers: ctx.approvers, operationId: ctx.operationId,
      idempotencyKey: ctx.idempotencyKey, clientId: ctx.clientId, consent: ctx.consent } }
    const launch = await launches.inviteNew(workspaceId, flowId, revisionId, request)
    if (launch.counts.invited) await dispatcher.dispatchInvitation(launch.id, request)
    return { revisionId, launchId: launch.id, invited: launch.counts.invited, reference: recipient.reference }
  }
  const [member] = (await readAudience(services, workspaceId, ctx.person.id, args)).members
  if (!member?.canInvite || member.contactVersion !== args.contactVersion) {
    throw new ToolRefusal('contact_ineligible', 'Refresh the audience and choose an eligible contact.')
  }
  const launch = await launches.launch({ workspaceId, flowId: String(args.flowId), operatorId: ctx.person.id,
    contactIds: [member.contactId], channel: 'email', commandKey: `agent:${ctx.operationId}`,
    agent: { ...ctx.actor, approvers: ctx.approvers, operationId: ctx.operationId,
      revisionId: String(args.revisionId), contactVersion: member.contactVersion },
  })
  if (launch.counts.invited) await dispatcher.dispatchInvitation(launch.id)
  return { revisionId: launch.revisionId, launchId: launch.id, invited: launch.counts.invited }
}

export async function stopEmail(services: PencilServices, workspaceId: string, responseId: string, ctx: ToolContext) {
  const stopped = await services.distribution.contacts.stop(workspaceId, await writerEmail(services, workspaceId, responseId), ctx.person.id, `Form response, recorded by ${ctx.agent.name}`.slice(0, 200))
  return { responseId, stopped }
}
