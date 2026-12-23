import { object } from './fields'
import { plainText } from './plain-text'

/** One Jotform question as the shared field mapper reads it, and how its answers become text. */
export type JotformField = { id: string; title: string; source: string; type?: string; properties: Record<string, unknown>; required: boolean; helper?: string }
/** These hold no answer. Pencil shows one question at a time, so nothing is lost with them. */
const layout = new Set(['control_button', 'control_pagebreak', 'control_divider', 'control_captcha', 'control_collapse', 'control_image'])
const direct: Record<string, string> = {
  control_fullname: 'short_text', control_textbox: 'short_text', control_textarea: 'long_text', control_address: 'long_text', control_email: 'email', control_phone: 'phone_number',
  control_number: 'number', control_spinner: 'number', control_datetime: 'date', control_head: 'statement', control_text: 'statement',
}
const choice: Record<string, string> = { control_dropdown: 'dropdown', control_radio: 'multiple_choice', control_checkbox: 'multiple_choice' }

function mapped(question: Record<string, any>): Pick<JotformField, 'type' | 'properties'> {
  const source = String(question.type ?? '')
  if (source in choice) {
    // A predefined list such as US States is named, not written out, so its options cannot be known here.
    const options = String(question.options ?? '').split('|').map(label => plainText(label).trim()).filter(Boolean)
    if (!options.length || (question.special && question.special !== 'None')) return { type: 'short_text', properties: {} }
    return { type: choice[source], properties: { choices: options.map(label => ({ ref: label, label })), ...(source === 'control_checkbox' ? { allow_multiple_selection: true } : {}), ...(question.allowOther === 'Yes' ? { allow_other_choice: true } : {}) } }
  }
  if (source === 'control_rating') return { type: 'rating', properties: { steps: Number(question.stars) || undefined } }
  if (source === 'control_scale') return { type: 'opinion_scale', properties: { steps: Number(question.scaleAmount) || undefined, start_at_one: String(question.scaleFrom ?? '1') !== '0' } }
  // Someone who read the review may name one of the importer's own types to keep an answer that has none, such as long_text for a payment.
  return { type: source.startsWith('control_') ? direct[source] : source, properties: {} }
}

/** GET /form/{id}/questions, in the order people meet them. */
export function jotformFields(questions: Record<string, unknown>): JotformField[] {
  return Object.entries(questions).map(([key, value]) => ({ key, question: object(value) }))
    .filter(({ question }) => !layout.has(String(question.type)))
    .sort((a, b) => Number(a.question.order) - Number(b.question.order))
    .map(({ key, question }) => ({ id: String(question.qid ?? key), title: plainText(question.text).trim() || String(question.name ?? key), source: String(question.type ?? ''), ...mapped(question),
      required: question.required === 'Yes', ...(question.description ? { helper: plainText(question.description) } : {}) }))
}

const texts = (value: unknown): string[] => value == null || value === '' ? [] : typeof value === 'object' ? Object.values(value).flatMap(texts) : [String(value)]
/** One answer as the CSV mapper reads it. A value that does not fit is passed on as it is, so the review names its row. */
export function jotformAnswer(field: JotformField, entry: Record<string, any>): string {
  const value = entry.answer, parts = texts(value)
  if (!parts.length) return ''
  if (field.type === 'multiple_choice') return field.properties.allow_multiple_selection ? JSON.stringify(parts) : parts.join(', ')
  if (field.type === 'date' && value.year && value.month && value.day && !value.hour) return [value.year, String(value.month).padStart(2, '0'), String(value.day).padStart(2, '0')].join('-')
  if (field.source === 'control_fullname') return parts.join(' ')
  if (field.source === 'control_phone' && value.full === undefined) return parts.join(' ')
  if (field.source === 'control_address') return parts.join(', ')
  // The rest of a payment answer repeats its lines for programs.
  const { paymentArray: _repeated, ...lines } = object(value)
  return typeof value === 'object' && !Array.isArray(value) ? texts(lines).join('\n') : parts.join('\n')
}
