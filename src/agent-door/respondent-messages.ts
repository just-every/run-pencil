import { nativeId as id } from './ids'
import { ToolRefusal } from './refusal'
import type { JsonSchema, JsonSchemaObject } from '../base/agent-door/types.ts'
import type { PencilServices } from '../core/app/services'
import { formSettings } from '../core/shared/hiddenFields'
import { respondentString, respondentTextDefaults, respondentTextLimits, type RespondentText, type RespondentTextKey } from '../core/shared/respondentText'
import type { ConfirmationSettings } from '../core/shared/confirmationSettings'
import { leftOutOfConfirmation, namedRecall } from '../core/shared/confirmationRecall'

type Builder = PencilServices['flows']
type Draft = Awaited<ReturnType<Builder['getBuilderDraft']>>
type Confirmation = { emailStepId: string; subject: string; message: string }

const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject => ({ type: 'object', properties, required, additionalProperties: false })
const says: Record<RespondentTextKey, string> = {
  startLabel: 'First button.', nextLabel: 'Next button.', submitLabel: 'Last button.', progressText: 'May use {remaining}.', requiredMessage: 'Shown when a required answer is missing.',
  closedMessage: 'Shown when a person or a deadline closed the form.', limitMessage: 'Shown when the completion target closed the form, for example when a course is full.',
}
const texts = Object.fromEntries((Object.keys(respondentTextDefaults) as RespondentTextKey[]).map(key => [key, { type: 'string', description: `${says[key]} Default: ${respondentTextDefaults[key]}`,
  maxLength: key.endsWith('Label') ? respondentTextLimits.labelCharacters : respondentTextLimits.messageCharacters }]))
const confirmation = object({
  emailStepId: { ...id as object, description: 'The email question whose answer receives it.' },
  subject: { type: 'string', minLength: 1, maxLength: 200 }, message: { type: 'string', minLength: 1, maxLength: 4000,
    description: 'Pencil adds below it that the mail is automated and that replies are not monitored, so say here how to reach the company, for example to give a place back. {{questionId}} puts in that person’s answer only where the owner lets answers of that type go into the email. Otherwise it stays blank, and leftOut names it.' },
})
const mail = (settings: ConfirmationSettings | undefined) => settings?.enabled
  ? { emailStepId: settings.emailStepId ?? null, subject: settings.subject, message: settings.body, includesAnswers: settings.includeAnswers } : null

export const respondentMessagesWrite = {
  verb: 'set_messages', title: 'Save what respondents read and receive', clauses: ['LANG-002', 'RESP-020'],
  description: 'Change the draft’s closed-form and full-form messages, button labels, and the one confirmation email a respondent gets after completion (after payment on a payment form). Plain text. Only what you pass changes: an empty text returns to Pencil’s default and confirmation null turns the email off. Somebody who asked to stop email gets none. Nothing is live or sent until publish. Publishing keeps the places and their count, and ends the deadline unless you pass it again.',
  inputSchema: object({ flowId: id, expectedVersion: { type: 'integer', minimum: 0 }, text: object(texts, []),
    confirmation: { anyOf: [confirmation, { type: 'null' }] } }, ['flowId', 'expectedVersion']),
  outputSchema: object({ draftVersion: { type: 'integer', minimum: 0 }, text: object(texts, []),
    confirmation: { anyOf: [object({ emailStepId: { anyOf: [id, { type: 'null' }] }, subject: { type: 'string' }, message: { type: 'string' }, includesAnswers: { type: 'boolean' } }), { type: 'null' }] },
    problem: { anyOf: [{ type: 'string', description: 'Why the confirmation email cannot reach respondents. Do not promise it to anyone.' }, { type: 'null' }] },
    leftOut: { type: 'array', items: { type: 'string' }, description: 'Questions that the subject or message names and that stay blank in the email. Write it without them, or ask the owner to choose Include an answer copy and the answer type in the builder.' } }),
}

export const confirmationLine = 'Emails each respondent: '
/** What an approver of a publication must know: this form will write to the people who answer it. */
export function describeConfirmation(draft: Pick<Draft, 'steps' | 'formSettings'>, problem: string | null) {
  const settings = draft.formSettings?.confirmation
  if (!settings?.enabled) return []
  const question = draft.steps.find(step => step.id === settings.emailStepId)
  const leftOut = leftOutOfConfirmation(draft, settings)
  return [`${confirmationLine}“${namedRecall(draft, settings.subject)}” to ${question ? `the address given in “${question.prompt}”` : 'the invited person'}${settings.includeAnswers ? ', with a copy of answers' : ''}`, ...(leftOut.length ? [`Stays blank in that email, because the form does not send these answers: ${leftOut.map(name => `“${name}”`).join(', ')}`] : []),
    ...(problem ? [`The confirmation will not arrive: ${problem}`] : [])]
}

const quoted = (says: string, words: string) => ({ says, line: `${says}“${words}”` })
/** The form's own words, so that nobody approves an email or a page they have not read. Each line starts with `says`. */
export function wordsToApprove(draft: Pick<Draft, 'steps' | 'formSettings'>) {
  const { confirmation, text } = draft.formSettings ?? {}
  return [...(confirmation?.enabled ? [quoted('The email says: ', namedRecall(draft, confirmation.body))] : []),
    ...(text?.limitMessage?.trim() ? [quoted('Once it is full the page says: ', text.limitMessage.trim())] : []),
    ...(text?.closedMessage?.trim() ? [quoted('Once it is closed the page says: ', text.closedMessage.trim())] : [])]
}

export const staysShut = 'Stays shut: '
/** A publication whose closing time has passed lets nobody new in. It only changes what the closed page says.
 * It names no count and no state: a sale while this waits must not undo the request. */
export function describeShut(draft: Pick<Draft, 'flow' | 'formSettings'>, limited: boolean) {
  const closed = respondentString(draft.formSettings?.text, 'closedMessage'), full = respondentString(draft.formSettings?.text, 'limitMessage')
  return [`${staysShut}the closing time has already passed, so nobody new can start, and an open form closes. Whoever has an earlier version open may still finish it while a place is free.`,
    `/f/${draft.flow.slug} will say: “${closed}”${limited && full !== closed ? `. While every place is taken it says: “${full}”` : ''}`]
}

export function proposedMessages(args: Record<string, unknown>) {
  const next = args.confirmation as Confirmation | null | undefined
  return [...Object.entries(args.text as RespondentText | undefined ?? {}).map(([key, value]) => `${key}: ${value || 'Pencil’s default'}`),
    ...(next ? [`Confirmation email “${next.subject}”: ${next.message}`] : next === null ? ['Confirmation email off'] : [])]
}

export async function setRespondentMessages(flows: Builder, problem: string | null, person: { id: string; workspaceId: string }, args: Record<string, unknown>) {
  const flowId = String(args.flowId), next = args.confirmation as Confirmation | null | undefined
  if (args.text === undefined && next === undefined) throw new ToolRefusal('invalid_arguments', 'Pass text, confirmation or both.')
  const draft = await flows.getBuilderDraft(person.workspaceId, flowId), current = draft.formSettings ?? formSettings()
  if (next && !draft.steps.some(step => step.id === next.emailStepId && step.questionType === 'email')) throw new ToolRefusal('invalid_arguments', 'Choose an email question of this draft as emailStepId.')
  const text = Object.fromEntries(Object.entries({ ...current.text, ...args.text as RespondentText | undefined }).filter(([, value]) => value))
  // An answer copy is the owner's own second choice in the builder. Changing the wording keeps it.
  const { includeAnswers = false, answerTypes = [] } = current.confirmation ?? {}
  const { text: _text, confirmation: _confirmation, ...rest } = current
  const saved = next === undefined ? current.confirmation : next ? { enabled: true, includeAnswers, answerTypes, emailStepId: next.emailStepId, subject: next.subject, body: next.message } : undefined
  const result = await flows.updateFormSettings({ workspaceId: person.workspaceId, operatorId: person.id, flowId, expectedVersion: Number(args.expectedVersion),
    settings: { ...rest, ...(Object.keys(text).length ? { text } : {}), ...(saved ? { confirmation: saved } : {}) } })
  return result.kind === 'updated' ? { draftVersion: result.draftVersion, text, confirmation: mail(saved), problem: saved?.enabled ? problem : null,
    leftOut: saved?.enabled ? leftOutOfConfirmation({ steps: draft.steps, formSettings: current }, saved) : [] } : result
}
