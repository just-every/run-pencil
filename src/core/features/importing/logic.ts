import { object } from './fields'
import type { ImportForm, ImportStep, ReportItem } from './model'
import type { ScreenLayout } from '../../shared/screenLayout'
function condition(raw: unknown, step: ImportStep): { predicate: string; expected: unknown } | undefined {
  const c = object(raw), vars = Array.isArray(c.vars) ? c.vars : []
  const ref = vars[0], value = vars[1]
  if (['and', 'or'].includes(c.op) && step.questionType === 'multiple_choice') {
    const parts = vars.map((v: unknown) => condition(v, step))
    if (parts.length && parts.every((p: any) => p?.predicate === 'any_of')) return { predicate: c.op === 'and' ? 'all_of' : 'any_of', expected: parts.flatMap((p: any) => p.expected) }
    return
  }
  if (ref?.type !== 'field' || ref.value !== step.sourceId || !value) return
  if (['single_choice', 'dropdown', 'multiple_choice'].includes(step.questionType ?? '') && c.op === 'is' && value.type === 'choice') {
    const choice = step.choices.find(v => v.sourceId === String(value.value))
    if (choice) return { predicate: step.questionType === 'multiple_choice' ? 'any_of' : 'equals', expected: step.questionType === 'multiple_choice' ? [choice.id] : choice.id }
  }
  if (step.questionType === 'yes_no' && c.op === 'is' && value.type === 'constant' && typeof value.value === 'boolean') return { predicate: 'equals', expected: value.value }
  const operators: Record<string, string> = { is: 'equals', equal: 'equals', greater_than: 'greater_than', greater_equal_than: 'greater_than_or_equal', lower_than: 'less_than', lower_equal_than: 'less_than_or_equal' }
  if (['rating', 'nps', 'number'].includes(step.questionType ?? '') && operators[c.op] && value.type === 'constant' && typeof value.value === 'number' && Number.isFinite(value.value)) return { predicate: operators[c.op], expected: value.value }
}
/** Every field reference in the order people meet them, including fields that have no native step. */
const fieldRefs = (fields: unknown): string[] => Array.isArray(fields) ? fields.flatMap(raw => {
  const field = object(raw)
  return [String(field.ref ?? field.id ?? ''), ...fieldRefs(object(field.properties).fields)]
}) : []
export function mapLogic(form: ImportForm, raw: unknown, fields?: unknown) {
  const incomplete = new Set<ImportStep>(), routed = new Set<ImportStep>(), refs = fieldRefs(fields)
  const omitted: { before: ImportStep; to?: ImportStep; at: number; report: ReportItem }[] = []
  const firstQuestion = form.steps.find(step => step.kind === 'question')
  const groups = form.steps.flatMap(step => {
    const screen = step.settings.screen as ScreenLayout | undefined
    if (screen?.kind !== 'group') return []
    return [{ head: step, tail: form.steps.find(member => member.id === screen.questionIds.at(-1))!, ids: screen.questionIds }]
  })
  const groupFor = (step: ImportStep) => groups.find(group => group.ids.includes(step.id))
  const exit = (step: ImportStep) => groupFor(step)?.tail ?? step
  const sourceFor = (ref: unknown) => {
    const group = groups.find(group => group.head.groupSourceId === ref)
    return group?.tail ?? form.steps.find(step => step.sourceId === ref && step.kind === 'question')
  }
  /** An omitted field sends nobody anywhere itself: the step people reach just before it does. */
  const stepBefore = (ref: unknown) => {
    const at = refs.indexOf(String(ref ?? ''))
    if (at < 0) return
    const earlier = new Set(refs.slice(0, at)), before = form.steps.findLast(step => step.kind === 'welcome' || step.kind === 'question' && earlier.has(step.sourceId))
    return before && { before: exit(before), at }
  }
  for (const [i, item] of (Array.isArray(raw) ? raw : []).entries()) {
    const logic = object(item), actions = Array.isArray(logic.actions) ? logic.actions : []
    if (!actions.length) { const source = sourceFor(logic.ref) ?? firstQuestion; if (source) incomplete.add(exit(source)); form.report.push({ location: `/logic/${i}`, label: String(logic.ref ?? 'Logic'), sourceType: String(logic.type ?? ''), state: 'unsupported', change: 'No path imported', reason: 'No supported jump action.' }) }
    let defaultSeen = false
    for (const [j, actionValue] of actions.entries()) {
      const action = object(actionValue), details = object(action.details), to = object(details.to), c = object(action.condition)
      const source = sourceFor(logic.ref)
      const destination = form.steps.find(s => (s.sourceId === to.value || s.groupSourceId === to.value) && s.kind !== 'welcome')
      const sourceGroup = source && groupFor(source), destinationGroup = destination && groupFor(destination)
      const insideSource = sourceGroup && sourceGroup.tail.id !== source.id
      const insideDestination = destinationGroup && destinationGroup.head.id !== destination.id
      const report = { location: `/logic/${i}/actions/${j}`, label: source?.prompt ?? String(logic.ref ?? 'Logic'), sourceType: String(action.action ?? 'unknown'), state: 'unsupported' as ReportItem['state'], change: 'No path imported', reason: 'Only same-question supported comparisons and forward destinations are imported; calculations, hidden variables and cross-question conditions are omitted.' }
      if (logic.type === 'field' && source && destination && !insideSource && !insideDestination && action.action === 'jump' && !defaultSeen && ['field', 'thankyou'].includes(to.type)) {
        const mapped = condition(c, source)
        if (c.op === 'always') { source.next = destination.id; routed.add(source); defaultSeen = true; report.state = 'imported'; report.change = `${source.prompt} → ${destination.prompt} (default)`; report.reason = 'Ordered unconditional jump.' }
        else if (mapped) { form.rules.push({ source: source.id, destination: destination.id, predicate: mapped.predicate, expected: mapped.expected, position: form.rules.filter(r => r.source === source.id).length }); report.state = 'imported'; report.change = `${source.prompt} → ${destination.prompt}`; report.reason = `First matching ${mapped.predicate} path.` }
      }
      // Calculations never route a respondent: an omitted add/subtract/multiply/divide/set leaves the question's paths intact.
      if (report.state === 'unsupported' && action.action !== 'jump') report.reason = 'Calculations and variables are not imported; the question keeps its imported paths.'
      if (report.state === 'unsupported' && action.action === 'jump' && insideSource) report.reason = 'A question group can branch only after its last question. This jump needs native repair before publication.'
      if (report.state === 'unsupported' && action.action === 'jump' && insideDestination) report.reason = 'A jump must enter a question group at its first question. This jump needs native repair before publication.'
      form.report.push(report)
      const skipped = !source && logic.type === 'field' && action.action === 'jump' ? stepBefore(logic.ref) : undefined
      if (skipped) {
        // Only a field that always led to one place still says where to go without its answer.
        const always = c.op === 'always' && !actions.some(other => object(other).action === 'jump' && other !== actionValue)
        omitted.push({ ...skipped, to: always && !insideDestination ? destination : undefined, at: skipped.at, report })
        continue
      }
      if (report.state === 'unsupported' && action.action === 'jump' && (source ?? firstQuestion)) incomplete.add(exit((source ?? firstQuestion)!))
    }
  }
  // Several omitted fields can follow one step. People met the first of them first.
  const settled = new Set<ImportStep>()
  for (const { before, to, report } of omitted.sort((a, b) => a.at - b.at)) {
    report.label = before.prompt
    if (settled.has(before) || routed.has(before)) { report.reason = 'This jump belonged to a field that was not imported. The question before it already leads elsewhere.'; continue }
    settled.add(before)
    if (to) { before.next = to.id; report.state = 'changed'; report.change = `${before.prompt} → ${to.prompt}`; report.reason = 'This jump belonged to the field after it, which was not imported. The question before that field now leads where it led.' }
    else { incomplete.add(before); report.reason = 'This jump belonged to the field after this question, which was not imported. Choose where this question leads before publishing.' }
  }
  for (const source of incomplete) source.next = null
}
