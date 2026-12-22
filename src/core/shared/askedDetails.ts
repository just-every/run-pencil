import type { FlowStep } from '../app/api'
import type { QuestionType } from './questionKinds'
import { screenLayout } from './screenLayout'

/** RESP-005: the details a form asks for that tell the business who answered. Every question of the publication
 * counts, whichever path reaches it. The rule errs towards finding one: a false match only drops "anonymous". */
const byType: Partial<Record<QuestionType, string>> = {
  full_name: 'name', email: 'email address', phone: 'phone number', postal_address: 'postal address', url: 'web address',
}
const byWording: ReadonlyArray<readonly [string, RegExp]> = [
  ['name', /names?\b|\binitials\b|\bsignature\b|who (are you|you are)/i],
  ['email address', /e-?mail/i],
  ['phone number', /\b(tele|cell)?phone\b|\bmobile\b|whats ?app|\b(cell|tel)\b/i],
  ['postal address', /(?<!(e-?mail|ip|web) )\baddress\b|\b(zip|post) ?code/i],
  ['contact details', /contact|linked ?in|reach you|\bhandle\b/i],
  ['reference number', /\b(account|booking|customer|employee|invoice|member|order|policy|staff|student)[ -]?(number|no\.|id\b|code|reference)/i],
]
const listedOrder = ['name', 'email address', 'phone number', 'postal address', 'web address', 'contact details', 'reference number']
const typed: ReadonlyArray<QuestionType> = ['short_text', 'long_text', 'number']
const listed: ReadonlyArray<QuestionType> = ['single_choice', 'multiple_choice', 'dropdown']
/** A choice list identifies only when it is a list of the people answering. */
const ownName = /\byour ((first|last|full) )?name\b|who (are you|you are)/i

export function askedDetails(steps: ReadonlyArray<FlowStep>): string[] {
  const headings = new Map<string, string>()
  for (const step of steps) {
    const layout = screenLayout(step)
    for (const id of layout?.questionIds ?? []) headings.set(id, `${layout!.title} ${layout!.description ?? ''}`)
  }
  const found = new Set<string>()
  for (const step of steps) {
    if (step.kind !== 'question' || !step.questionType) continue
    const declared = byType[step.questionType]
    if (declared) { found.add(declared); continue }
    const wording = `${step.prompt} ${step.helperText ?? ''} ${headings.get(step.id) ?? ''}`
    if (listed.includes(step.questionType) && ownName.test(wording)) found.add('name')
    if (typed.includes(step.questionType)) for (const [detail, pattern] of byWording) if (pattern.test(wording)) found.add(detail)
  }
  return listedOrder.filter(detail => found.has(detail))
}
