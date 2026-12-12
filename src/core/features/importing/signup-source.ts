import { ValidationError } from '../../shared/errors'
import type { ColumnMapping, ImportForm, ImportInput } from './model'

// Use the same field mapper and immutable history as a definition upload.
// The file supplies answers only. It cannot define consent or delivery rules.
export function signupDefinition(input: ImportInput) {
  if (input.definition || input.google || !input.csv.trim()) throw new ValidationError('Choose a signup CSV without a form definition or provider settings.')
  return {
    title: 'Imported signups',
    fields: [
      { ref: 'work_email', title: 'Work email', type: 'email', validations: { required: true } },
      { ref: 'company', title: 'Company', type: 'short_text' },
      { ref: 'invite_code', title: 'Invite code', type: 'short_text' },
      { ref: 'source', title: 'Original source', type: 'short_text' },
    ],
    thankyou_screens: [{ ref: 'thanks', title: 'Thank you' }],
  }
}

export function signupColumns(headers: string[], form: ImportForm): ColumnMapping[] {
  const targets = new Map(form.steps.filter(step => step.kind === 'question').map(step => [step.sourceId, step.id]))
  const aliases = new Map([
    ['email', 'work_email'], ['email_address', 'work_email'], ['company_name', 'company'],
    ['invitation_code', 'invite_code'], ['original_source', 'source'],
  ])
  return headers.map((header, column) => {
    const key = header.trim().toLowerCase().replace(/[ -]+/g, '_')
    const target = ['created_at', 'submitted_at', 'signed_up_at', 'timestamp'].includes(key)
      ? 'submittedAt' : targets.get(aliases.get(key) ?? key) ?? 'skip'
    return { column, target }
  })
}
