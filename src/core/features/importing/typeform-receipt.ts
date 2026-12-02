import type { ColumnMapping, ImportForm, ReportItem, TypeformReceipt } from './model'

export function typeformReceipt(
  form: ImportForm, headers: string[], columns: ColumnMapping[], counts: number[],
  responses: TypeformReceipt['responses'], answers: number,
): TypeformReceipt {
  const items = new Map(form.report.map(item => [item.location, item]))
  const known = new Set(form.steps.flatMap(step => [step.prompt, step.sourceId, ...step.choices.map(choice => choice.label)]))
  const omitted = new Map<string, ReportItem | null>()
  for (const item of form.report) {
    if (item.state === 'unsupported' && /^\/fields\/\d+(?:\/properties\/fields\/\d+)*$/.test(item.location)) {
      omitted.set(item.label, omitted.has(item.label) ? null : item)
    }
  }
  return {
    responses,
    answers,
    columns: columns.map(({ column, target }) => {
      const item = items.get(`/csv/columns/${column}`)!
      const header = headers[column]
      return { column, nonblank: counts[column], skipped: target === 'skip', reason: typeformColumnReason(item, header, known, omitted) }
    }),
  }
}

function typeformColumnReason(item: ReportItem, header: string, known: Set<string>, omitted: Map<string, ReportItem | null>) {
  if (item.state === 'imported' || item.label === 'Private source column') return item.reason
  if (/^(#|response id|response_id)$/i.test(header)) return 'The source response ID does not become a Pencil identity. Each original row stays distinct.'
  if (/^ending$/i.test(header)) return 'The historical Ending label is not stored for imported responses.'
  if (/^(tags|score)$/i.test(header)) return 'This Typeform response metadata has no imported native field.'
  const unsupported = omitted.get(header)
  if (unsupported) return unsupported.reason
  return known.has(header)
    ? 'Excluded by the reviewed column mapping. Choose the intended question or option to import it.'
    : 'No current supported question or option matches this column. A saved export can include a deleted or renamed question.'
}
