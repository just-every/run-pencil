import { nativeId as id } from './ids'
import type { JsonSchema, JsonSchemaObject } from '../base/agent-door/types.ts'
import type { PencilServices } from '../core/app/services'
import type { NotificationMode } from '../core/features/notifications/repository'
import { confirmationCounts } from '../core/features/notifications/confirmation-counts'
import { otherAnswerMail } from '../core/features/notifications/recipients'

const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const string = { type: 'string' }, count = { type: 'integer', minimum: 0 }
const nullable = (value: JsonSchema): JsonSchema => ({ anyOf: [value, { type: 'null' }] })
const modes = { enum: ['immediately', 'daily', 'off'] }
const list = (item: JsonSchema): JsonSchema => ({ type: 'array', items: item })
type Sponsor = { id: string; workspaceId: string; email: string }

export const answerMailChoice = { ...modes, description: 'Email to your sponsor about new answers: immediately (one per answer), daily (one digest) or off. Without it the first publication starts them on immediately, and a form that is already published changes nothing. Applies only while they have no setting on this form. A setting they already have is kept.' }
const answerMailOutput = object({
  sponsor: { type: 'string', description: 'Address of the person you act for.' }, mode: modes, summary: string,
  nextDigestAt: nullable({ type: 'string', format: 'date-time' }),
  others: list(object({ name: string, mode: modes })), alerts: list(object({ rule: string, recipients: list(string) })),
  problem: nullable({ type: 'string', description: 'Why mail is not going out at the moment.' }),
  confirmations: { ...object({ accepted: count, waiting: count, failed: count, unknown: count, cancelled: count }),
    description: 'Confirmation emails to the people who answered, by last known state. accepted: the mail service took it, which does not prove it arrived. cancelled: Pencil held it back, because the person asked for no more email, earlier mail came back or the address cannot be used. failed, unknown and cancelled are not sent again. pencil.flows.sign_ups names each person and the reason. Tell your sponsor, who can write to them.' },
})
export const answerMailRead = {
  verb: 'answer_mail', title: 'Check who is emailed about new answers', readOnly: true, clauses: ['NOTIFY-002', 'NOTIFY-005'],
  description: 'Who gets email when someone answers this form, and how often. confirmations counts what became of the emails to the people who answered. mode is the setting of your sponsor, the person you act for: immediately (one email per answer), daily (one digest) or off. others lists teammates who turned mail on for themselves. alerts lists published rules that email named people about matching answers. No email carries answers. Marked tests and imports never cause one.',
  inputSchema: object({ flowId: id }), outputSchema: answerMailOutput,
}
export const answerMailWrite = {
  verb: 'set_answer_mail', title: 'Change your sponsor’s email about new answers', clauses: ['NOTIFY-002', 'NOTIFY-003'],
  description: 'Set how often your sponsor is emailed about new answers on this form: immediately, daily or off. Use the mode from answer_mail or publish as expected_revision. This is their own setting, so turn mail on only when they ask. It never changes what a teammate chose.',
  inputSchema: object({ flowId: id, mode: modes }), outputSchema: answerMailOutput,
}

export function describeAnswerMail(email: string, mode: NotificationMode) {
  return mode === 'immediately' ? `${email} gets an email for each new answer`
    : mode === 'daily' ? `${email} gets one email a day with the number of new answers` : `${email} gets no email about new answers`
}

export async function answerMail(services: PencilServices, db: D1Database, sponsor: Sponsor, flowId: string) {
  const [state, rest, confirmations] = await Promise.all([
    services.notifications.preferences.read(sponsor.workspaceId, flowId, sponsor.id),
    otherAnswerMail(db, sponsor.workspaceId, flowId, sponsor.id), confirmationCounts(db, sponsor.workspaceId, flowId)])
  return { sponsor: sponsor.email, mode: state.mode, summary: `${describeAnswerMail(sponsor.email, state.mode)}.`,
    nextDigestAt: state.daily?.nextOpening ?? null, ...rest, problem: state.senderError ?? state.failureReason, confirmations }
}
