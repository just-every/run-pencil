import { ToolRefusal } from '../base/agent-door/index.ts'
import type { JsonSchema, JsonSchemaObject, ToolContext } from '../base/agent-door/types.ts'
import type { PencilServices } from '../core/app/services'

type Args = Record<string, unknown>
const id = { type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' }
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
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
export const audienceRead = {
  verb: 'audience', title: 'Read email invitation progress', scope: 'pencil.audience.read', readOnly: true,
  description: 'For a published revision, count email invitations, released completions, eligible new contacts, eligible pending reminders and permitted open feedback follow-ups assigned to your sponsor. Members are opaque IDs only. Incomplete invitations and private saves grant no feedback contact permission. Use replyToResponseId as responseId with pencil.flows.follow_up. Pass next as after for another page of 50. Optional contactId narrows both counts and rows.',
  clauses: ['AUD-003', 'AUD-004', 'DIST-004', 'PROG-004'],
  inputSchema: object({ flowId: id, revisionId: id, after: id, contactId: id }, ['flowId', 'revisionId']),
  outputSchema: object({ revisionId: id, counts: object({ invited: count, sent: count, completed: count,
    eligibleToInvite: count, eligibleParticipants: count, eligibleIncomplete: count, eligibleToRemind: count, needsReply: count }),
    members: { type: 'array', items: member }, next: { anyOf: [id, { type: 'null' }] } }),
}
export const inviteWrite = {
  verb: 'invite', title: 'Invite one contact by email', scope: 'pencil.audience.write',
  description: 'Send one invitation on the current published revision, including its scheduled reminder if still eligible. Use an authorized canInvite contactId and contactVersion from pencil.flows.audience. Reuse the idempotency key on retry. Read audience for current delivery and response status.',
  clauses: ['AUD-004', 'AUD-005', 'AUD-006', 'DIST-003', 'DIST-004'],
  inputSchema: object({ flowId: id, revisionId: id, contactId: id, contactVersion: timestamp }),
  outputSchema: object({ revisionId: id, launchId: id, invited: count }),
}

export function readAudience(services: PencilServices, workspaceId: string, operatorId: string, args: Args) {
  return services.distribution.launches.audience({ workspaceId, operatorId, flowId: String(args.flowId),
    revisionId: String(args.revisionId), contactId: args.contactId as string | undefined, after: args.after as string | undefined })
}

export async function inviteContact(services: PencilServices, workspaceId: string, args: Args, ctx: ToolContext) {
  const { launches, dispatcher } = services.distribution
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
