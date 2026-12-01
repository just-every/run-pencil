import type { ImportStep, ReportItem } from './model'

/** The first ordinary question owns the screen; answers retain their own IDs. */
export function mapQuestionGroup(input: {
  field: Record<string, any>
  sourceId: string
  location: string
  item: ReportItem
  steps: ImportStep[]
  report: ReportItem[]
  add: (raw: unknown, location: string) => void
}) {
  const { field, sourceId, location, item, steps, report, add } = input
  const properties = field.properties && typeof field.properties === 'object' && !Array.isArray(field.properties) ? field.properties : {}
  if (!Array.isArray(properties.fields) || !properties.fields.length) {
    item.state = 'unsupported'
    item.change = 'Group omitted'
    item.reason = 'A question group needs a fields array containing supported questions.'
    return
  }
  const start = steps.length
  properties.fields.forEach((child: unknown, index: number) => add(child, `${location}/properties/fields/${index}`))
  const imported = steps.slice(start)
  const first = imported.findIndex(step => step.kind === 'question')
  const last = imported.findLastIndex(step => step.kind === 'question')
  const members = first < 0 ? [] : imported.slice(first, last + 1)
  if (!members.length) {
    item.state = 'unsupported'
    item.change = 'Group omitted'
    item.reason = 'No supported questions remain in this group. Any retained statements appear as individual screens.'
  } else {
    members[0].groupSourceId = sourceId
    members[0].groupEntryId = imported[0].id
    members[0].groupHasTrailingStatements = last < imported.length - 1
    members[0].settings.screen = {
      kind: 'group', title: String(field.title ?? ''),
      ...(properties.description == null ? {} : { description: String(properties.description) }),
      questionIds: members.map(step => step.id),
    }
    item.change = 'Question group'
    const questions = members.filter(member => member.kind === 'question').length
    item.reason = `Heading, description and ${questions} supported questions share one screen. Each question retains its own answer identity, required state and validation.`
    if (members.length !== imported.length) {
      item.state = 'changed'
      item.reason += ' Statements before the first or after the last group question appear as individual screens.'
    }
    if (members.some(step => step.kind === 'statement' && step.settings.continueLabel)) {
      item.state = 'changed'
      item.reason += ' Statements in the group use the group’s navigation. Their saved labels apply when they are standalone.'
    }
  }
  const omitted = (key: string, path: string) => report.push({ location: path, label: item.label, sourceType: item.sourceType, state: 'unsupported', change: 'Group property omitted', reason: `${key} has no imported native behavior.` })
  for (const key of Object.keys(properties)) if (!['description', 'fields'].includes(key)) omitted(key, `${location}/properties/${key}`)
  for (const key of Object.keys(field.validations ?? {})) omitted(key, `${location}/validations/${key}`)
  for (const key of Object.keys(field)) if (!['id', 'ref', 'title', 'type', 'properties', 'validations'].includes(key)) omitted(key, `${location}/${key}`)
}
