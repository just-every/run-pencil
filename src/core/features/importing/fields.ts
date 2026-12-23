import { sha256 } from '../../../base/import-kit/src/provenance/identity'
import { forbiddenColumn, type ImportForm, type ImportStep, type QuestionType, type ReportItem } from './model'
import { forbiddenSource, sourceNames } from './source-privacy'
import { ValidationError } from '../../shared/errors'
import { mapQuestionGroup } from './typeform-groups'
import { mapTypeformSettings } from './typeform-meta'
import { hiddenSettingsIssue, type HiddenField } from '../../shared/hiddenFields'
export const networkQuestion = 'Its name reads as a network or IP address, which is never imported. If it asks something else, give it another title in the files, the same in both.'
export const stableId = (scope: string, id: string) => `i_${sha256(scope + ':' + id).slice(0, 28)}`
export function object(value: unknown): Record<string, any> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {} }
export function mapFields(definition: Record<string, any>, scope: string, forbidden: Set<string>, kept: readonly string[] = []): ImportForm {
  const report: ReportItem[] = [], steps: ImportStep[] = []
  const identities = new Set<string>()
  const omittedChildren = (values: unknown, path: string) => {
    if (!Array.isArray(values)) return
    for (const [i, value] of values.entries()) {
      const child = object(value), privateField = sourceNames(child).some(name => forbiddenSource(name, forbidden))
      report.push({ location: `${path}/${i}`, label: privateField ? 'Private source field' : String(child.title ?? '(untitled)'), sourceType: String(child.type ?? 'unknown'), state: 'unsupported', change: 'Nested field omitted', reason: 'Its parent field has no native representation; nested groups are not supported.' })
      omittedChildren(object(child.properties).fields, `${path}/${i}/properties/fields`)
    }
  }
  const add = (raw: unknown, location: string, kind?: 'welcome' | 'completion', inGroup = false) => {
    const field = object(raw), properties = object(field.properties), validations = object(field.validations)
    const type = String(field.type ?? kind ?? 'unknown'), sourceId = String(field.ref ?? field.id ?? '')
    const item: ReportItem = { location, label: String(field.title ?? '(untitled)'), sourceType: type, state: 'imported', change: '', reason: '' }
    report.push(item)
    if (!kind && type === 'hidden') { item.label = 'Private source field'; item.state = 'unsupported'; item.change = 'Field and answers omitted'; item.reason = 'Hidden source values cannot be imported from a field.'; return }
    // A question people saw is named, so nobody believes its answers came along.
    if (!kind && sourceNames(field).some(name => forbiddenSource(name, forbidden))) { item.state = 'unsupported'; item.change = 'Question and answers left out'; item.reason = sourceNames(field).some(forbiddenColumn) ? networkQuestion : 'A hidden field has the same name, so their answers cannot be told apart. To keep this question, name that hidden field in keepHidden, or give the question another title in the definition and in the CSV heading.'; return }
    if (!sourceId || identities.has(sourceId)) { item.state = 'unsupported'; item.reason = 'Missing or duplicated field reference; no identity was guessed.'; return }
    identities.add(sourceId)
    if (!kind && (['group', 'inline_group'].includes(type) || type === 'contact_info' && Array.isArray(properties.fields))) {
      if (inGroup) {
        item.state = 'unsupported'; item.change = 'Nested group omitted'; item.reason = 'Question groups cannot contain another group.'
        omittedChildren(properties.fields, `${location}/properties/fields`)
      } else mapQuestionGroup({ field, sourceId, location, item, steps, report, add: (child, path) => add(child, path, undefined, true) })
      return
    }
    // Typeform's documented choice types: picture_choice follows allow_multiple_selection like multiple_choice; checkbox always allows several.
    const choiceTypes = ['multiple_choice', 'picture_choice', 'checkbox', 'dropdown', 'ranking']
    const selection: QuestionType = properties.allow_multiple_selection === true ? 'multiple_choice' : 'single_choice'
    const mapped: Record<string, QuestionType> = { short_text: 'short_text', long_text: 'long_text', email: 'email', multiple_choice: selection, picture_choice: selection, checkbox: 'multiple_choice', dropdown: 'dropdown', yes_no: 'yes_no', rating: 'rating', opinion_scale: 'rating', nps: 'nps', number: 'number', date: 'date', legal: 'consent', ranking: 'priority', phone_number: 'short_text', website: 'short_text' }
    if (['picture_choice', 'checkbox'].includes(type) && !(Array.isArray(properties.choices) && properties.choices.length)) { item.state = 'unsupported'; item.reason = 'A choice field without choices has no native representation. The field and its answers are omitted.'; return }
    if (type === 'statement' && steps.length === 0 && !kind && !inGroup) kind = 'welcome'
    const questionType = kind ? null : mapped[type]
    if (!kind && type === 'payment') {
      const currency = String(properties.currency ?? '').toUpperCase()
      item.state = 'unsupported'; item.change = 'Payment question omitted'
      item.reason = `${currency && currency !== 'USD' ? `This form charges in ${currency}. Pencil’s payment step charges only in US dollars, so it cannot take this payment.` : 'Pencil takes payment with its own payment step, in US dollars through Stripe Checkout. Add that step to the draft and set its prices there: none are copied.'} Earlier payments stay in Stripe. To keep the exported amounts as text, change this field’s type to long_text in the definition, then delete that step from the draft and join the path around it before publishing.`
      return
    }
    if (!kind && !questionType) { item.state = 'unsupported'; item.reason = type === 'statement' ? 'Only an opening statement has a native screen. It has no answers. Add its text to the next question.' : 'No native question representation. The field and its answers are omitted. To keep the answers as text, change this field’s type to long_text in the definition, then delete that step from the draft and join the path around it before publishing.'; omittedChildren(properties.fields, `${location}/properties/fields`); return }
    const choices = choiceTypes.includes(type) && Array.isArray(properties.choices) ? properties.choices.map((c: any, i: number) => ({ id: stableId(scope, `${sourceId}:choice:${c.ref ?? c.id ?? i}`), sourceId: String(c.ref ?? c.id ?? i), label: String(c.label ?? '') })) : []
    const settings: Record<string, unknown> = {}
    const supportsOther = ['single_choice', 'multiple_choice', 'dropdown'].includes(questionType ?? '')
    if (supportsOther && properties.allow_other_choice !== undefined && typeof properties.allow_other_choice !== 'boolean') throw new ValidationError('Typeform allow_other_choice must be a Boolean.')
    if (supportsOther && properties.allow_other_choice === true) {
      const id = stableId(scope, `${sourceId}:other`)
      settings.otherChoiceId = id
      // Other is implicit in the Typeform definition, rather than a member of choices.
      choices.push({ id, sourceId: 'other', label: 'Other' })
    }
    if (questionType === 'rating') {
      const start = type === 'rating' ? 1 : properties.start_at_one === true ? 1 : 0
      if (!Number.isInteger(properties.steps) || (type === 'opinion_scale' && typeof properties.start_at_one !== 'boolean')) { item.state = 'unsupported'; item.reason = 'A scale needs explicit steps and opinion-scale start_at_one.'; return }
      settings.min = start; settings.max = start + properties.steps - 1
      const labels = object(properties.labels)
      for (const [source, target] of [['left','lowLabel'],['center','middleLabel'],['right','highLabel']]) if (labels[source] !== undefined) settings[target] = labels[source]
    }
    if (questionType === 'multiple_choice') { settings.minSelections = validations.min_selection ?? (validations.required ? 1 : 0); settings.maxSelections = validations.max_selection ?? choices.length }
    if (questionType === 'number') { if (validations.min_value !== undefined) settings.min = validations.min_value; if (validations.max_value !== undefined) settings.max = validations.max_value }
    if (questionType === 'short_text' || questionType === 'long_text') { if (validations.max_length !== undefined) settings.maxLength = validations.max_length; if (validations.min_length !== undefined) settings.minLength = validations.min_length }
    if (questionType === 'date') {
      if (properties.structure !== undefined) settings.displayFormat = ({ MMDDYYYY:'MM/DD/YYYY', DDMMYYYY:'DD/MM/YYYY', YYYYMMDD:'YYYY-MM-DD' } as Record<string,string>)[String(properties.structure)] ?? properties.structure
      if (properties.separator !== undefined) settings.separator = properties.separator
    }
    if (questionType === 'consent') settings.statement = String(field.title ?? '')
    if (['phone_number', 'website'].includes(type)) { item.state = 'changed'; item.change = 'Short text'; item.reason = 'Phone or URL validation is not imported; the native 200-character limit applies.' }
    else if (type === 'statement') { item.state = 'changed'; item.change = 'Welcome screen'; item.reason = 'Only the first statement can become the welcome screen.' }
    else { item.change = kind ?? questionType!; item.reason = 'Prompt, description, required state and supported answer semantics are mapped.' }
    const step: ImportStep = { id: stableId(scope, sourceId), sourceId, sourceType: type, kind: kind ?? 'question', questionType: questionType ?? null, prompt: String(field.title ?? ''), helperText: properties.description == null ? null : String(properties.description), required: validations.required === true, settings, choices, next: null }
    steps.push(step)
    // Each property not represented by native behavior receives its own review item.
    const known = new Set(['description', ...(choiceTypes.includes(type) ? ['choices'] : []), ...(supportsOther ? ['allow_other_choice'] : []), ...(['multiple_choice', 'picture_choice'].includes(type) ? ['allow_multiple_selection'] : []), ...(['rating', 'opinion_scale'].includes(type) ? ['steps', 'labels'] : []), ...(type === 'opinion_scale' ? ['start_at_one'] : []), ...(questionType === 'date' ? ['structure', 'separator'] : [])])
    for (const [i, choice] of (Array.isArray(properties.choices) ? properties.choices : []).entries()) for (const key of Object.keys(object(choice))) if (!['id', 'ref', 'label'].includes(key)) report.push({ location: `${location}/properties/choices/${i}/${key}`, label: step.prompt, sourceType: type, state: 'unsupported', change: 'Choice property omitted', reason: `${key} is not reproduced.` })
    for (const [key] of Object.entries(properties)) if (!known.has(key)) report.push({ location: `${location}/properties/${key}`, label: step.prompt, sourceType: type, state: 'unsupported', change: 'Property omitted', reason: `${key} has no imported native behavior.` })
    for (const key of Object.keys(validations)) if (!['required', ...(['short_text','long_text'].includes(questionType ?? '') ? ['max_length','min_length'] : []), ...(questionType === 'multiple_choice' ? ['min_selection', 'max_selection'] : []), ...(questionType === 'number' ? ['min_value', 'max_value'] : [])].includes(key)) report.push({ location: `${location}/validations/${key}`, label: step.prompt, sourceType: type, state: 'unsupported', change: 'Validation omitted', reason: `${key} is not reproduced; native validation applies.` })
    for (const key of Object.keys(field)) if (!['id', 'ref', 'title', 'type', 'properties', 'validations'].includes(key)) report.push({ location: `${location}/${key}`, label: step.prompt, sourceType: type, state: 'unsupported', change: 'Property omitted', reason: `${key} is not reproduced.` })
  }
  for (const [i, screen] of (definition.welcome_screens ?? []).entries()) {
    if (i === 0) add(screen, `/welcome_screens/${i}`, 'welcome')
    else report.push({ location: `/welcome_screens/${i}`, label: String(screen.title ?? ''), sourceType: 'welcome', state: 'unsupported', change: 'Screen omitted', reason: 'Only one first welcome screen is supported.' })
  }
  for (const [i, field] of definition.fields.entries()) add(field, `/fields/${i}`)
  for (const [i, screen] of (definition.thankyou_screens ?? []).entries()) add(screen, `/thankyou_screens/${i}`, 'completion')
  if (!steps.some(s => s.kind === 'completion')) {
    steps.push({ id: stableId(scope, 'generated-completion'), sourceId: 'generated-completion', sourceType: 'generated', kind: 'completion', questionType: null, prompt: 'Thank you', helperText: null, required: false, settings: {}, choices: [], next: null })
    report.push({ location: '/thankyou_screens', label: 'Thank you', sourceType: 'missing', state: 'changed', change: 'Completion added', reason: 'A native flow requires a completion screen.' })
  }
  steps.forEach((step, i) => { if (step.kind !== 'completion') step.next = steps[i + 1]?.id ?? null })
  let settings = mapTypeformSettings(definition.settings, report)
  if (kept.length) {
    const declared = definition.hidden as string[] | undefined ?? []
    const unknown = kept.find(name => !declared.includes(name) || forbiddenSource(name, forbidden))
    if (unknown !== undefined) throw new ValidationError(`${unknown} is not a hidden field this form declares, or it holds network identity, which is never kept.`)
    const hiddenFields = kept.map((name): HiddenField => ({ id: stableId(scope, `hidden:${name}`), name, type: /email/i.test(name) ? 'email' : 'text',
      category: /email|name|phone/i.test(name) ? 'identifying' : /^utm_/.test(name) ? 'campaign' : /^(?:fbclid|gclid|gbraid|wbraid|ga_client_id)$/.test(name) ? 'click_id' : 'plain' }))
    settings = { ...settings, hiddenFields, identityMode: hiddenFields.some(field => field.category === 'identifying') ? 'identified' : 'anonymous' }
    const issue = hiddenSettingsIssue(settings)
    if (issue) throw new ValidationError(issue)
    for (const { name } of hiddenFields) report.push({ location: `/hidden/${declared.indexOf(name)}`, label: name, sourceType: 'hidden field', state: 'imported', change: 'Hidden field', reason: 'Kept because this review asked for it. New links can carry the same parameter.' })
  }
  for (const key of Object.keys(definition)) if (!(key === 'hidden' && kept.length === definition.hidden.length) && !['id', 'title', 'fields', 'welcome_screens', 'thankyou_screens', 'logic', 'settings'].includes(key)) report.push({ location: `/${key}`, label: key, sourceType: 'form property', state: 'unsupported', change: 'Omitted', reason: ['hidden', 'variables'].includes(key) ? key === 'hidden' ? 'Hidden fields and their answers are left out unless the review names them to keep.' : 'Variables and scoring are not imported.' : 'Settings, styling, integrations and other form properties are not reproduced.' })
  return { title: String(definition.title ?? ''), steps, rules: [], report, ...(settings ? { settings } : {}) }
}
