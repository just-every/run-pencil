import { ValidationError } from '../../shared/errors'
import { object } from './fields'
import { jotformAnswer, jotformFields } from './jotform-fields'
import type { ImportInput, ReportItem } from './model'

const cell = (value: string) => `"${value.replaceAll('"', '""')}"`
const content = (value: unknown) => object(value).content ?? value
function parsed(text: string, name: string): unknown {
  try { return JSON.parse(text) } catch { throw new ValidationError(`${name} is not valid JSON. Nothing was written.`) }
}
/** Jotform writes created_at on its server's clock, US Eastern, without an offset. */
const eastern = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'medium' })
function utc(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return value
  const summer = Date.parse(value.replace(' ', 'T') + '-04:00')
  if (Number.isNaN(summer)) return value
  return new Date(eastern.format(summer) === value ? summer : summer + 3_600_000).toISOString()
}

/**
 * Jotform's form, questions and submissions, exactly as its API returns them, read as one definition and one response export
 * whose "#" is the submission ID. The rest of the import is the ordinary one, so a later export adds only what is new.
 */
export function jotformSource(input: ImportInput): ImportInput {
  const given = object(parsed(input.definition, 'The Jotform definition')), form = object(content(given.form)), questions = object(content(given.questions))
  if (typeof form.title !== 'string' || !form.title.trim() || !Object.keys(questions).length) throw new ValidationError('Give {"form": the answer of GET /form/{id}, "questions": the answer of GET /form/{id}/questions}. Nothing was written.')
  const pages = input.csv.trim() ? parsed(input.csv, 'The Jotform submissions') : []
  const rows = (Array.isArray(pages) ? pages : [pages]).flatMap(page => { const list = content(page); if (!Array.isArray(list) && page !== list) throw new ValidationError('Jotform submissions need the list GET /form/{id}/submissions returns. Nothing was written.'); return list as unknown[] }).map(object)
  if (rows.some(row => !row.id || !row.created_at || !row.answers)) throw new ValidationError('Every Jotform submission needs its id, created_at and answers. Nothing was written.')
  if (rows.some(row => form.id && row.form_id && String(row.form_id) !== String(form.id))) throw new ValidationError('These submissions belong to another Jotform form. Nothing was written.')
  const fields = jotformFields(questions), kept = fields.filter(field => field.type), asked = kept.filter(field => field.type !== 'statement')
  const live = rows.filter(row => row.status !== 'DELETED'), answers = (id: string) => live.filter(row => object(object(row.answers)[id]).answer != null)
  const notes: ReportItem[] = []
  const report = (location: string, label: string, state: ReportItem['state'], change: string, reason: string) => notes.push({ location: `/jotform/${location}`, label, sourceType: 'Jotform', state, change, reason })
  for (const field of fields.filter(field => !field.type)) report(`questions/${field.id}`, field.title, 'unsupported', `Question and ${answers(field.id).length} answers left at Jotform`, /upload|signature/.test(field.source)
    ? 'Files and signatures stay at Jotform. Download them before you close the account. To keep only the links, change this question’s type to long_text in the definition.'
    : 'There is no matching question here. To keep the answers as text, change this question’s type to long_text in the definition, then delete that question from the draft before publishing.')
  report('conditions', form.title, 'unsupported', 'Conditions, calculations, emails and connections left at Jotform', 'These files do not hold them. Set up what you still need on the draft.')
  if (rows.length) report('times', 'Submission times', 'changed', 'Read as US Eastern time', 'Jotform gives its server’s time without a time zone. Compare one answer with the time Jotform shows.')
  if (live.length < rows.length) report('trash', 'Trash', 'unsupported', `${rows.length - live.length} submissions in Jotform’s trash left out`, 'They were deleted there.')
  const marked = live.filter(row => String(row.notes ?? '').trim())
  if (marked.length) report('notes', 'Staff notes', 'unsupported', `${marked.length} notes left at Jotform`, `Your own notes on submissions are not imported. They are on ${marked.slice(0, 20).map(row => row.id).join(', ')}${marked.length > 20 ? ' and others' : ''}.`)
  if (Number(form.count) > rows.length) report('missing', 'Submissions', 'changed', `${rows.length} of ${form.count} submissions are in this file`, 'Jotform returns at most 1,000 at a time. Import the other pages with the same definition: only new answers are added.')
  const repeated = (title: string) => asked.filter(field => field.title === title).length > 1
  const csv = [['#', ...asked.map(field => repeated(field.title) ? field.id : field.title), 'Submit Date (UTC)'], ...live.map(row => [String(row.id), ...asked.map(field => jotformAnswer(field, object(object(row.answers)[field.id]))), utc(String(row.created_at))])]
  const { source: _source, ...rest } = input
  return { ...rest, notes, csv: rows.length ? csv.map(row => row.map(cell).join(',')).join('\n') : '',
    definition: JSON.stringify({ title: form.title.trim(), fields: kept.map(field => ({ ref: field.id, title: field.title, type: field.type, properties: { ...field.properties, ...(field.helper ? { description: field.helper } : {}) }, validations: field.required && field.type !== 'statement' ? { required: true } : {} })) }) }
}
