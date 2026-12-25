import type { FlowGraph } from './answerRecall'
import { calculationInputs } from './calculationInputs'
import type { ConfirmationSettings } from './confirmationSettings'

type Graph = Pick<FlowGraph, 'steps' | 'formSettings'>
const token = /\{\{([^{}]*)\}\}/g

/** Text fields share the explicit short/long text gate; booleans use Yes / No. */
export function permittedType(type: string | null | undefined, settings: ConfirmationSettings): boolean {
  if (!settings.includeAnswers || !type) return false
  if (type === 'text') return settings.answerTypes.includes('short_text') || settings.answerTypes.includes('long_text')
  return settings.answerTypes.includes(type === 'boolean' ? 'yes_no' : type)
}

/** RESP-020: whether the owner lets this answer, hidden field or calculation go into the confirmation email. */
function recallAllowed({ steps, formSettings }: Graph, settings: ConfirmationSettings) {
  const calculations = formSettings?.calculations ?? []
  const question = (id: string) => steps.some(step => step.id === id && step.kind === 'question' && permittedType(step.questionType, settings))
  const hidden = (id: string) => formSettings?.hiddenFields.some(field => field.id === id && permittedType(field.type, settings)) ?? false
  const calculated = (id: string) => permittedType(calculations.find(value => value.id === id)?.type, settings)
  return (reference: string) => {
    if (reference.startsWith('hidden:')) return hidden(reference.slice(7))
    if (!reference.startsWith('variable:')) return question(reference)
    const id = reference.slice(9), inputs = calculationInputs(calculations, id)
    return calculated(id) && [...inputs.answers].every(question) && [...inputs.hidden].every(hidden) && [...inputs.variables].every(calculated)
  }
}

/** Takes out what the owner does not let go into the email. */
export function recallFilter(flow: Graph, settings: ConfirmationSettings) {
  const allowed = recallAllowed(flow, settings)
  return (text: string) => text.replace(token, (whole, reference: string) => allowed(reference.trim()) ? whole : '')
}

const nameOf = ({ steps, formSettings }: Graph, reference: string) =>
  reference.startsWith('hidden:') ? formSettings?.hiddenFields.find(field => field.id === reference.slice(7))?.name
    : reference.startsWith('variable:') ? formSettings?.calculations?.find(value => value.id === reference.slice(9))?.name
      : steps.find(step => step.id === reference)?.prompt

/** The words with the name of each question in place of its id, for a person who reads them before anything is sent. */
export const namedRecall = (flow: Graph, text: string) => text.replace(token, (whole, reference: string) => {
  const name = nameOf(flow, reference.trim())
  return name === undefined ? whole : `[${name}]`
})

/** The questions and fields that the subject or the message names and that stay blank in the email. */
export function leftOutOfConfirmation(flow: Graph, settings: ConfirmationSettings): string[] {
  const allowed = recallAllowed(flow, settings)
  const references = [...`${settings.subject}\n${settings.body}`.matchAll(token)].map(match => match[1].trim())
  return [...new Set(references)].filter(reference => !allowed(reference)).map(reference => nameOf(flow, reference) ?? reference)
}
