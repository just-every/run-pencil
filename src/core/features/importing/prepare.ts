import { signupColumns, signupDefinition } from './signup-source'
import { surveyMonkeySource } from './surveymonkey-source'
import { decodeLogo } from '../brand'
import type { LinkPreviewUpload } from '../../shared/linkPreview'
import { choiceLimit, structureLimitIssue } from '../../shared/formLimits'
import { Buffer } from 'node:buffer'
import { canonicalJson, sha256, type SourceBundle, type TargetEffect, type Json, type SourceRecord } from '../../../base/import-kit/src/d1/index'
import manifest from '../../../../seed.json'
import { typeSettingsValid } from '../../shared/questionTypes'
import { ValidationError } from '../../shared/errors'
import { submissionLimits, workflowTag } from '../submissions'
import { csvRows } from './csv'
import { responseStore } from './response-store'
import { rowErrorStore } from './row-errors'
import { sourceRecords } from './source-records'
import { mapFields, object, stableId } from './fields'
import { mapLogic } from './logic'
import { reportGraph } from './graph-report'
import { mapResponses, suggestColumns, unanswered } from './response-mapping'
import { mappingVersion, type ImportInput, type ParsedResponse } from './model'
import { formEffect, responseEffect } from './effects'
import { nativeValueStrings } from './effect-values'
import { forbiddenSource, forbiddenSources } from './source-privacy'
import { googleSource } from './google-source'
import { googleTime } from './google-time'
import { googleIdentity } from './google-fields'
import { importedOtherText, otherChoiceId } from './choice-response'
import { importedStructure, responseId, typeformResponseColumn, typeformScope, type EarlierImport } from './typeform-history'
import { canonicalHash } from '../../../base/import-kit/src/provenance/canonical-hash'
export function prepareImport(input: ImportInput, workspaceId: string, hashPayload = canonicalHash, history: { earlier?: EarlierImport[]; erased?: Set<string>; attempt?: number } = {}) {
  const definitionBytes = Buffer.byteLength(input.definition), csvBytes = Buffer.byteLength(input.csv)
  if (definitionBytes + csvBytes > 8 * 1024 * 1024) throw new ValidationError('Import files exceed the 8 MiB combined upload limit. Nothing was written.')
  const signup = input.source === 'signup-csv'
  const google = input.source === 'google-forms', monkey = input.source === 'surveymonkey'
  if (input.source && !['typeform', 'google-forms', 'surveymonkey', 'signup-csv'].includes(input.source)) throw new ValidationError('Unknown import source.')
  if (!google && input.google) throw new ValidationError('Google settings require the Google Forms source.')
  if (google && !input.definition.trim() && !input.csv.trim()) throw new ValidationError('Provide a Google definition or response CSV.')
  let definition: Record<string, any>
  if (signup) definition = signupDefinition(input)
  else try { definition = object(JSON.parse(input.definition || (google ? '{}' : ''))) } catch { throw new ValidationError('Form JSON is not valid.') }
  if (!google && !monkey && (!Array.isArray(definition.fields) || typeof definition.title !== 'string' || !definition.title.trim())) throw new ValidationError('Form JSON needs a title and fields array.')
  if (!google && !monkey) for (const key of ['welcome_screens', 'thankyou_screens', 'logic']) if (definition[key] !== undefined && !Array.isArray(definition[key])) throw new ValidationError(`${key} must be an array.`)
  if (definition.hidden !== undefined && (!Array.isArray(definition.hidden) || definition.hidden.some((name: unknown) => typeof name !== 'string'))) throw new ValidationError('Hidden source names must be an array of strings.')
  const plannedAt = input.plannedAt ?? new Date().toISOString()
  const formHash = sha256(input.definition), csvHash = sha256(input.csv), files = sha256(`${formHash}:${csvHash}`)
  // Files whose import was undone can be imported again. The first import keeps the identity it always had.
  const digest = history.attempt ? sha256(`${files}:again-${history.attempt}`) : files
  const namespace = `${signup ? 'signup-csv' : monkey ? 'surveymonkey' : google ? 'google-forms' : 'documented-form'}:${digest}`, ownFlowId = stableId(workspaceId, signup || google || monkey ? namespace : digest)
  const googleParsed = google ? googleSource(input, definition, namespace) : undefined
  const monkeyParsed = monkey ? surveyMonkeySource(input, definition, namespace) : undefined
  const normalizedCsv = monkeyParsed?.csv ?? input.csv
  const kept = !google && !monkey && !signup ? [...new Set(input.keepHidden ?? [])] : []
  const forbidden = googleParsed?.forbidden ?? forbiddenSources(definition, kept)
  // A later export of a form already here adds its new answers to the earlier ones, if every question still means the same.
  const differing = new Set<string>()
  const joins = history.earlier?.find(item => {
    if (!item.matchable) return false
    const now = mapFields(definition, typeformScope(item.digest), forbidden, kept)
    for (const step of importedStructure(now).steps) if (!item.structure.steps.includes(step)) differing.add(`“${JSON.parse(step).prompt}”`)
    return canonicalJson(importedStructure(now) as never) === canonicalJson(item.structure as never) && canonicalJson((now.settings?.hiddenFields ?? []).map(field => field.id)) === canonicalJson(item.hidden)
  })
  const flowId = joins?.flowId ?? ownFlowId
  const form = monkeyParsed?.form ?? googleParsed?.form ?? mapFields(definition, joins ? typeformScope(joins.digest) : namespace, forbidden, kept)
  if (input.notes) form.report.push(...input.notes)
  if (!google && !monkey) mapLogic(form, definition.logic, definition.fields)
  reportGraph(form)
  const limits = manifest.limits
  if ((monkey ? definition.pages.reduce((n:number,page:any)=>n+page.questions.length,0) : google ? definition.items?.length ?? 0 : definition.fields.length) + (definition.welcome_screens?.length ?? 0) + (definition.thankyou_screens?.length ?? 0) > limits.steps.perRevision || form.steps.length > limits.steps.perRevision || form.title.length > 200 || limits.flowRevisions.perFlow < 2) throw new ValidationError('Form exceeds the configured flow, revision, step or title limits. Nothing was written.')
  if (structureLimitIssue(form.steps)) throw new ValidationError(structureLimitIssue(form.steps)!)
  for (const step of form.steps) {
    if (!typeSettingsValid(step.questionType, step.settings)) throw new ValidationError('A question has invalid native type settings. Nothing was written.')
    if (step.prompt.length > 1000 || !step.prompt.trim() || (step.helperText?.length ?? 0) > 1000 || step.choices.length > choiceLimit(step.questionType) || (step.questionType === 'priority' && step.choices.length > limits.steps.priorityOptionsPerStep) || form.rules.filter(r => r.source === step.id).length > limits.steps.branchRulesPerStep) throw new ValidationError(`Question ${step.id} (${step.choices.length} choices) exceeds the configured prompt, choice or branch limits. Nothing was written.`)
    if (new Set(step.choices.map(c => c.id)).size !== step.choices.length || new Set(step.choices.map(c => c.label.trim().toLowerCase())).size !== step.choices.length || step.choices.some(c => !c.label.trim() || c.label.length > 300)) throw new ValidationError('Choices need distinct nonempty labels within 300 characters.')
    if (['single_choice', 'multiple_choice', 'dropdown', 'priority'].includes(step.questionType ?? '') && !step.choices.length) throw new ValidationError('A choice question has no choices.')
    if (step.questionType === 'rating' && (!Number.isInteger(step.settings.min) || !Number.isInteger(step.settings.max) || Number(step.settings.max) <= Number(step.settings.min) || Number(step.settings.max) - Number(step.settings.min) > 10)) throw new ValidationError('A scale exceeds native rating limits.')
    if (step.questionType === 'multiple_choice' && (!Number.isInteger(step.settings.minSelections) || !Number.isInteger(step.settings.maxSelections) || Number(step.settings.minSelections) < 0 || Number(step.settings.maxSelections) < Number(step.settings.minSelections) || Number(step.settings.maxSelections) > step.choices.length)) throw new ValidationError('Selection bounds are invalid.')
  }
  if (!google && !form.steps.some(s => s.kind === 'question')) throw new ValidationError('No supported questions remain to import.')
  // The normalized form now owns every retained field. Do not keep the parsed
  // upload, including discarded source fields, live while consuming the CSV.
  definition = {}
  const csv = csvRows(normalizedCsv), firstRow = csv.next().value, headers: string[] = firstRow?.cells ?? [], errors = rowErrorStore()
  errors.push(...(firstRow?.errors ?? []))
  function* admittedRows() { for (const row of csv) { if (row.row - 1 > limits.responses.perRevision) throw new ValidationError('CSV exceeds the configured responses-per-revision limit. Nothing was written.'); yield row } }
  const forbiddenColumns = headers.flatMap((header, column) => forbiddenSource(header, forbidden) || googleParsed?.hardColumns.has(column) ? [column] : [])
  const columns = input.columns?.map(column => ({ ...column })) ?? monkeyParsed?.columns ?? googleParsed?.columns ?? (signup ? signupColumns(headers, form) : suggestColumns(headers, form, forbiddenColumns))
  if (columns.length !== headers.length || new Set(columns.map(c => c.column)).size !== headers.length || columns.some(c => c.column < 0 || c.column >= headers.length)) throw new ValidationError('Review exactly one mapping for each CSV column.')
  if (google) {
    const assigned = new Set<string>()
    for (const c of columns) {
      if (c.target === 'skip' || forbiddenColumns.includes(c.column)) continue
      if (c.target === 'startedAt' || c.target === 'submittedAt' && !/^timestamp$/i.test(headers[c.column].trim())) throw new ValidationError('Google response exports supply only the original Timestamp submission column; choose that column explicitly.')
      const question = form.steps.find(s => s.kind === 'question' && s.id === c.target)
      if (c.choice && (!question || c.choice !== otherChoiceId(question))) throw new ValidationError(question && otherChoiceId(question) ? `For this question a column of its own holds only the Other text: use the choice ${otherChoiceId(question)}. Fixed selections stay together in one column without a choice.` : 'This question has no Other option, so a column maps to the question alone, without a choice.')
      const key = c.choice ? `${c.target}:${c.choice}` : c.target
      if (assigned.has(key)) throw new ValidationError('More than one column maps to this answer or timestamp. Review each column explicitly.')
      assigned.add(key)
      if (!['startedAt', 'submittedAt'].includes(c.target) && !form.steps.some(s => s.kind === 'question' && s.id === c.target)) throw new ValidationError('Unknown or unsupported mapped question.')
    }
  }
  const headed = new Set(form.report.map(item => item.label)), aboutAnswer = /^(?:#|(?:response type|stage date|start date|submit date|ending|tags)(?: \(utc\))?)$/i
  for (const c of columns) {
    const prohibited = forbiddenColumns.includes(c.column)
    if (prohibited) { c.target = 'skip'; delete c.choice }
    if (google && googleIdentity(headers[c.column]) && c.target !== 'skip' && form.steps.find(s => s.id === c.target)?.questionType !== 'email') throw new ValidationError('Collected identity can only be explicitly mapped to an ordinary email question.')
    form.report.push({ location: `/csv/columns/${c.column}`, label: prohibited && (!google || forbiddenSource(headers[c.column], forbidden)) ? 'Private source column' : headers[c.column], sourceType: 'CSV column', state: c.target === 'skip' ? 'unsupported' : 'imported', change: c.target === 'skip' ? 'Never imported' : c.target, reason: google ? `${googleParsed!.counts[c.column]} nonblank cells ${c.target === 'skip' ? 'skipped' : 'mapped'}. ${prohibited ? googleParsed!.hardReasons.get(c.column) ?? 'Private metadata is never imported.' : googleIdentity(headers[c.column]) && c.target !== 'skip' ? 'Explicitly retained as ordinary email answer data only; never contacts, invitations, sessions or notifications.' : c.target === 'skip' ? googleParsed!.skipReasons.get(c.column) ?? 'Skipped by the reviewed mapping.' : 'Blank cells stay unanswered; native limits apply.'}` : prohibited ? 'Hidden and network/IP source identities are discarded before storage and cannot be mapped.' : c.target !== 'skip' ? 'Column mapping reviewed by the operator; blank cells remain unanswered.' : signup || monkey || headed.has(headers[c.column]) || aboutAnswer.test(headers[c.column].trim()) ? 'Skipped by the reviewed column mapping.' : 'This heading names no single question or option in the definition, so its answers are left out. If the old form renamed one, map this column to it before importing.' })
  }
  if (headers.length && !signup && !monkey) for (const label of unanswered(form, columns)) form.report.push({ location: '/csv/unanswered', label, sourceType: 'question', state: 'unsupported', change: 'No column holds its answers', reason: 'If the old form renamed it, map the column with the new heading to it before importing. Answers brought in without it are not filled in by a later export.' })
  const responses = responseStore()
  const idColumn = typeformResponseColumn(input, headers), sourceIds = new Map<string, number>(), names = new Map<number, string>()
  const typeColumn = idColumn < 0 ? -1 : headers.findIndex((header, i) => /^response type$/i.test(header.trim()) && columns.some(c => c.column === i && c.target === 'skip'))
  // A tag is how a team marks work done on an answer, so it stays with that answer.
  const tagColumn = idColumn < 0 ? -1 : headers.findIndex((header, i) => /^tags$/i.test(header.trim()) && columns.some(c => c.column === i && c.target === 'skip')), tagged = new Map<number, string[]>()
  if (tagColumn >= 0) Object.assign(form.report.find(item => item.location === `/csv/columns/${tagColumn}`)!, { state: 'changed', change: 'Kept as submission tags', reason: 'Tags separated by commas stay on their answers in Submissions.' })
  const submitColumn = columns.find(c => c.target === 'submittedAt')?.column ?? -1
  let alreadyHere = 0, unfinished = 0
  const answered: Record<string, number> = {}
  function* newRows() {
    for (const row of admittedRows()) {
      const sourceId = idColumn < 0 ? '' : row.cells[idColumn] ?? ''
      if (sourceId && !row.errors.length) {
        // People who stopped part way never sent these answers. They are counted, not turned into finished responses.
        if (typeColumn >= 0 && submitColumn >= 0 && !row.cells[submitColumn] && /^(partial|started)$/i.test(row.cells[typeColumn] ?? '')) { unfinished++; continue }
        if (history.erased?.has(sourceId) || history.earlier?.some(item => item.recognized.has(sourceId))) { alreadyHere++; continue }
        const first = sourceIds.get(sourceId)
        if (first !== undefined) { errors.push({ row: row.row, column: headers[idColumn], message: `This response ID is already on row ${first}. Keep one of the two rows.` }); continue }
        sourceIds.set(sourceId, row.row); names.set(row.row, joins?.returning.get(sourceId) ?? responseId(flowId, sourceId))
        const tags = tagColumn < 0 ? [] : [...new Set((row.cells[tagColumn] ?? '').split(',').map(tag => tag.trim()).filter(Boolean))]
        if (tags.length > submissionLimits.tagsPerResponse || tags.some(tag => !workflowTag.safeParse(tag).success)) { errors.push({ row: row.row, column: headers[tagColumn], message: `Use at most ${submissionLimits.tagsPerResponse} tags of up to 40 characters.` }); continue }
        if (tags.length) tagged.set(row.row, tags)
      }
      yield row
    }
  }
  const time = googleParsed ? googleTime(input.csv, columns, input.google ?? {}, googleParsed.review) : undefined
  if (googleParsed) form.report.push({ location: '/google/interpretation', label: 'Google response interpretation', sourceType: 'operator settings', state: 'changed', change: `${googleParsed.review.dateOrder ?? 'Date order required'} · ${googleParsed.review.timeZone ?? 'Sheet time zone required'}`, reason: 'Sheet timestamps use this explicit zone and reviewed date order. Ambiguous and nonexistent local times are refused. Checkbox answers require unambiguous whole option labels.' })
  // Without a column of its own, an Other text and a renamed option look the same.
  const writeIns = new Map(form.steps.filter(step => otherChoiceId(step) && !columns.some(c => c.target === step.id && c.choice)).map(step => [step, 0]))
  const signupPreview: ParsedResponse[] = []
  const requiredEmail = signup ? form.steps.find(step => step.questionType === 'email') : undefined
  for (const response of mapResponses(newRows(), headers, form, columns, errors, forbiddenColumns, time ? { time, dateOrder: googleParsed!.review.dateOrder } : undefined, form.settings?.hiddenFields)) {
    const id = names.get(response.row)
    if (id) { response.id = id; names.delete(response.row) }
    const tags = tagged.get(response.row)
    if (tags) response.tags = tags
    if(monkeyParsed && Object.keys(monkeyParsed.contexts[response.row-2]?.hidden ?? {}).length) response.context=monkeyParsed.contexts[response.row-2]
    if (requiredEmail && !response.answers[requiredEmail.id]) {
      errors.push({ row: response.row, column: requiredEmail.prompt, message: 'Map a nonempty work email for each signup.' })
      continue
    }
    if (signup && signupPreview.length < 2) signupPreview.push(response)
    responses.add(response)
    for (const step of Object.keys(response.answers)) answered[step] = (answered[step] ?? 0) + 1
    for (const step of writeIns.keys()) if (importedOtherText(response.answers[step.id])) writeIns.set(step, writeIns.get(step)! + 1)
  }
  for (const [step, count] of writeIns) if (count) form.report.push({ location: `/responses/other/${step.id}`, label: step.prompt, sourceType: 'CSV rows', state: 'changed', change: `Answers kept as Other text: ${count}`, reason: 'They match no option in the definition. If the old form renamed an option, write the definition’s label in those rows before importing, or they count as Other.' })
  if (signup && !responses.length && !errors.length) throw new ValidationError('Include at least one signup after the CSV headings.')
  if (unfinished) form.report.push({ location: '/responses/unfinished', label: 'Unfinished answers', sourceType: 'CSV rows', state: 'unsupported', change: `${unfinished} left out`, reason: 'These people had not sent the form when it was exported. Keep the old form open until they finish, then import a later export.' })
  if (alreadyHere) form.report.push({ location: '/responses/already-here', label: 'Answers already here', sourceType: 'CSV rows', state: 'changed', change: `${alreadyHere} not imported again`, reason: 'Their response IDs match answers imported earlier, including any erased since.' })
  if (joins) form.report.push({ location: '/responses/joins', label: joins.title, sourceType: 'earlier import', state: 'changed', change: 'New answers join the earlier import', reason: 'This definition is the same as then. No second form is created, and the current draft stays as it is.' })
  else if (history.earlier?.length) form.report.push({ location: '/responses/separate', label: history.earlier[0].title, sourceType: 'earlier import', state: 'changed', change: 'New answers go to a separate form', reason: history.earlier.some(item => !item.matchable) ? 'The earlier import did not record response IDs. Answers in both exports would count twice: undo the earlier import first, or remove the overlap.' : `${differing.size ? `Different from the earlier import: ${[...differing].slice(0, 10).join(', ')}.` : 'A question, choice, title or kept hidden field differs from the earlier import.'} To add to it, use that import’s definition and keepHidden, and map each renamed column to its question.` })
  form.report.push({ location: '/custody', label: 'Original files', sourceType: 'artifact', state: 'unsupported', change: 'Original bytes not retained', reason: 'Only source hashes, safe mapping records and imported answers are retained. Keep your original files privately; hidden and network/IP values are discarded.' })
  form.report.push({ location: '/responses/identity', label: 'Response identity', sourceType: 'CSV rows', state: 'changed', change: 'Anonymous imported responses', reason: idColumn < 0 ? 'File digest and row position recognize exact repeat files. Different exports are not deduplicated across files; no contacts, sessions or effects are created.' : 'Response IDs recognize answers across exports of the same form. No contacts, sessions or effects are created.' })
  const source: SourceBundle = { records: [], artifacts: [{ name: 'form.json', sha256: formHash, size: definitionBytes, original: { status: 'unavailable', reason: 'not-supplied' } }, ...(csvBytes ? [{ name: monkey ? 'responses-bulk.json' : 'responses.csv', sha256: csvHash, size: csvBytes, original: { status: 'unavailable' as const, reason: 'not-supplied' as const } }] : [])], diagnostics: [] }
  const encodeValue = nativeValueStrings(), consentSteps = new Set(form.steps.filter(step => step.questionType === 'consent').map(step => step.id))
  const previewUpload = form.settings?.linkPreview?.image && 'base64' in form.settings.linkPreview.image ? form.settings.linkPreview.image as LinkPreviewUpload : undefined
  if (previewUpload) {
    const bytes=decodeLogo(previewUpload.base64), prefix=new TextEncoder().encode(previewUpload.mime+'\0'), fingerprint=new Uint8Array(prefix.length+bytes.length)
    fingerprint.set(prefix);fingerprint.set(bytes,prefix.length)
    form.settings={...form.settings!,linkPreview:{...form.settings!.linkPreview,image:{mime:previewUpload.mime,alt:previewUpload.alt,key:`previews/${workspaceId}/${flowId}/${sha256(fingerprint)}`}}}
  }
  const formTarget = formEffect(form, flowId, workspaceId, digest, plannedAt)
  const effectFor = (r: Pick<SourceRecord, 'kind' | 'payload'>): TargetEffect[] => r.kind === 'form' ? joins ? [] : [formTarget] : r.kind === 'response' ? [responseEffect(r.payload as unknown as ParsedResponse, flowId, workspaceId, encodeValue, consentSteps)] : []
  // Native response tables are expanded only for the record currently planned.
  const effects = { *values() { for (const record of source.records) yield* effectFor(record) } }
  const payload = form as unknown as Json
  const formRecord: SourceRecord = { namespace, kind: 'form', sourceId: 'form', payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: formHash, location: { artifact: 'form.json', pointer: '/' } }
  // Invalid rows retain locations and diagnostics, never unreviewed or skipped values.
  const { rejected, rowErrors } = errors.finish()
  source.records = sourceRecords(formRecord,responses,rejected,csvHash,hashPayload,monkey ? 'responses-bulk.json' : 'responses.csv')
  return { ...(signup ? { sourceName: 'signup-csv' as const, signupPreview } : {}), ...(monkey ? {sourceName:'surveymonkey' as const} : {}), ...(googleParsed ? { sourceName: 'google-forms' as const, google: googleParsed.review } : {}), plannedAt, form, previewUpload, flowId, namespace, digest, source, effects, headers, columns, forbiddenColumns, rowErrors, responseCount: responses.length, answered, ...(alreadyHere ? { alreadyHere } : {}), ...(unfinished ? { unfinished } : {}), ...(joins ? { joins: joins.flowId } : {}), mapping: { version: mappingVersion, map: (r: SourceRecord) => ({ effects: effectFor(r), unmapped: r.kind === 'form' ? form.report.filter(i => i.state !== 'imported').map(i => ({ field: i.location, reason: i.reason })) : [], ...(r.kind === 'rejected-row' ? { rejection: 'CSV row is invalid; inspect every listed row error.' } : {}) }) } }
}
