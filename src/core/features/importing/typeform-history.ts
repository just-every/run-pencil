import { canonicalJson } from '../../../base/import-kit/src/d1/index'
import type { D1Database } from '../../../base/import-kit/src/d1/index'
import { targetIdentity } from '../../../base/import-kit/src/d1/erasure-index'
import { csvRows } from './csv'
import { object, stableId } from './fields'
import type { ImportForm, ImportInput, ReportItem } from './model'

/** Typeform's export starts with "#", its own ID for each response. The same form exported again carries the same IDs. */
export const typeformResponseColumn = (input: Pick<ImportInput, 'source'>, headers: string[]) => (input.source ?? 'typeform') === 'typeform' && headers[0]?.trim() === '#' ? 0 : -1
export const responseId = (flowId: string, sourceId: string, again = 0) => stableId(flowId, `response-${sourceId}${again ? `:again-${again}` : ''}`)
export const typeformScope = (digest: string) => `documented-form:${digest}`

/** What an answer means: a later export may join earlier answers only when every question still asks the same thing. */
export type Structure = { title: string; steps: string[] }
type Shape = { id: string; type: string | null; prompt: string; settings: Record<string, unknown>; choices: { id: string; label: string }[] }
const structure = (title: string, steps: Shape[]): Structure => ({ title, steps: steps.map(step => canonicalJson(step as never)).sort() })
export const importedStructure = (form: ImportForm) => structure(form.title, form.steps.filter(step => step.kind === 'question').map(step => ({ id: step.id, type: step.questionType, prompt: step.prompt, settings: step.settings, choices: step.choices.map(({ id, label }) => ({ id, label })) })))

/** One earlier import of the same form. `recognized` holds the source IDs whose answers are here or were erased here.
 * `returning` holds those an undo removed: an ID never names a second record, so a returning answer gets a fresh one. */
export type EarlierImport = { flowId: string; digest: string; title: string; hidden: string[]; structure: Structure; matchable: boolean; recognized: Set<string>; returning: Map<string, string> }

/** What this workspace knows of each source ID in one form: here, erased, or removed by an undo. */
async function identify(db: D1Database, workspaceId: string, flowId: string, sourceIds: string[]) {
  const recognized = new Set<string>(), gone = new Set<string>(), returning = new Map<string, string>()
  let open = sourceIds
  for (let again = 0; open.length; again++) {
    const left: string[] = []
    for (let at = 0; at < open.length; at += 10_000) {
      const sources = new Map(open.slice(at, at + 10_000).map(id => [responseId(flowId, id, again), id]))
      // An erased answer stays erased, whether or not its ID is still noted here. Only an undo leaves an ID with neither a response nor an erasure.
      const known = (await db.prepare('SELECT e.target_id id,EXISTS(SELECT 1 FROM responses r WHERE r.id=e.target_id) present FROM form_import_native_epochs e WHERE e.target_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...sources.keys()])).all<{ id: string; present: number }>()).results
      const identities = new Map([...sources.keys()].map(id => [targetIdentity(workspaceId, 'response', id), id]))
      const erased = new Set((await db.prepare('SELECT identity FROM ik_d1_erased_targets WHERE destination=? AND identity IN (SELECT value FROM json_each(?))').bind(workspaceId, JSON.stringify([...identities.keys()])).all<{ identity: string }>()).results.map(item => identities.get(item.identity)!))
      const found = new Set([...known.map(item => item.id), ...erased])
      for (const id of erased) { recognized.add(sources.get(id)!); gone.add(sources.get(id)!) }
      for (const item of known) if (!erased.has(item.id)) item.present ? recognized.add(sources.get(item.id)!) : left.push(sources.get(item.id)!)
      if (again) for (const [id, source] of sources) if (!found.has(id)) returning.set(source, id)
    }
    open = left
  }
  return { recognized, returning, erased: gone }
}
function exportedIds(input: ImportInput) {
  const rows = csvRows(input.csv), column = typeformResponseColumn(input, rows.next().value?.cells ?? []), ids: string[] = []
  if (column >= 0) for (const row of rows) if (row.cells[column]) ids.push(row.cells[column])
  return ids
}
/** People erased here before their import was undone. The undo took the form away, so no earlier import names them any more. */
export async function erasedSources(db: D1Database, workspaceId: string, input: ImportInput): Promise<Set<string>> {
  const erased = new Set<string>()
  if ((input.source ?? 'typeform') !== 'typeform' || !input.csv) return erased
  const scopes = (await db.prepare(`SELECT namespace FROM (SELECT namespace FROM ik_d1_streams WHERE destination=?1 UNION SELECT namespace FROM ik_jobs WHERE destination=?1)
    WHERE namespace GLOB ?2 AND EXISTS(SELECT 1 FROM ik_d1_erased_targets WHERE destination=?1)`).bind(workspaceId, typeformScope('*')).all<{ namespace: string }>()).results
  const flows = scopes.map(row => stableId(workspaceId, row.namespace.slice(typeformScope('').length)))
  const removed = (await db.prepare('SELECT value id FROM json_each(?) WHERE value NOT IN (SELECT id FROM flows)').bind(JSON.stringify(flows)).all<{ id: string }>()).results
  const ids = removed.length ? exportedIds(input) : []
  for (const { id } of removed) for (const source of (await identify(db, workspaceId, id, ids)).erased) erased.add(source)
  return erased
}

/** Google Forms and SurveyMonkey exports carry no ID Pencil matches, so a later one brings every answer again. Say so by its time, before anything is stored. */
export async function overlaps(db: D1Database, workspaceId: string, source: 'google-forms' | 'surveymonkey', form: ImportForm, flowId: string, submitted: () => Iterable<string>, timeZone = 'UTC'): Promise<ReportItem[]> {
  const imports = (await db.prepare("SELECT v.title,i.source_digest digest,(SELECT max(completed_at) FROM responses r WHERE r.revision_id=i.revision_id AND r.source='imported') last,(SELECT json_group_object(s.stable_id,s.prompt) FROM flow_steps s WHERE s.revision_id=i.revision_id) prompts FROM form_import_revisions i JOIN flow_revisions v ON v.id=i.revision_id JOIN flows f ON f.id=i.flow_id WHERE f.workspace_id=? AND f.id<>?").bind(workspaceId, flowId).all<{ title: string; digest: string; last: string | null; prompts: string }>()).results
  const asked = form.steps.filter(step => step.kind === 'question')
  // A file whose rows carry their own offset may come with a zone that names no clock.
  const local = (time: string) => { try { return `${new Date(time).toLocaleString('sv-SE', { timeZone })} (${timeZone})` } catch { return time } }
  return imports.flatMap(({ title, digest, last, prompts }) => {
    const known = JSON.parse(prompts) as Record<string, string>, prompt = (step: typeof asked[number]) => known[stableId(`${source}:${digest}`, source === 'google-forms' ? JSON.stringify(['question', step.sourceId]) : step.sourceId)]
    // A CSV alone numbers its columns, so there every heading must match too.
    if (!last || !asked.some(step => prompt(step) !== undefined) || asked.every(step => step.sourceId.startsWith('csv:')) && asked.some(step => prompt(step) !== step.prompt)) return []
    let twice = 0
    for (const time of submitted()) if (time <= last) twice++
    return twice ? [{ location: '/responses/overlap', label: title, sourceType: 'earlier import', state: 'changed' as const, change: `Answers that may come in twice: ${twice}`, reason: `“${title}” already holds imported answers up to ${local(last)}. These files give no response ID Pencil can match, so every row here goes to a separate form. If this is a later export of that form, remove the answers up to and including that time and review again.` }] : []
  })
}

export async function earlierImports(db: D1Database, workspaceId: string, input: ImportInput): Promise<EarlierImport[]> {
  if ((input.source ?? 'typeform') !== 'typeform' || !input.csv) return []
  let fields: unknown
  try { fields = object(JSON.parse(input.definition)).fields } catch { return [] }
  if (!Array.isArray(fields)) return []
  const refs = fields.flatMap(field => [field, ...(Array.isArray(object(object(field).properties).fields) ? object(object(field).properties).fields : [])]).map(field => String(object(field).ref ?? object(field).id ?? '')).filter(Boolean)
  const revisions = (await db.prepare('SELECT i.flow_id flowId,i.revision_id revisionId,i.source_digest digest,v.title,v.form_settings_json settings FROM form_import_revisions i JOIN flow_revisions v ON v.id=i.revision_id JOIN flows f ON f.id=i.flow_id WHERE f.workspace_id=? ORDER BY v.created_at,i.flow_id').bind(workspaceId).all<{ flowId: string; revisionId: string; digest: string; title: string; settings: string }>()).results
  if (!revisions.length) return []
  const stepIds = new Map(revisions.map(row => [row.revisionId, refs.map(ref => stableId(typeformScope(row.digest), ref))]))
  const related = new Set((await db.prepare('SELECT DISTINCT s.revision_id id FROM json_each(?) e JOIN json_each(e.value,\'$[1]\') r JOIN flow_steps s ON s.revision_id=json_extract(e.value,\'$[0]\') AND s.stable_id=r.value').bind(JSON.stringify([...stepIds])).all<{ id: string }>()).results.map(row => row.id))
  const found = revisions.filter(row => related.has(row.revisionId))
  if (!found.length) return []
  const sourceIds = exportedIds(input)
  return Promise.all(found.map(async row => {
    const { recognized, returning } = await identify(db, workspaceId, row.flowId, sourceIds)
    const steps = (await db.prepare("SELECT s.stable_id id,s.question_type type,s.prompt,s.question_settings_json settings,(SELECT json_group_array(json_object('id',c.stable_id,'label',c.label)) FROM (SELECT * FROM choice_options WHERE step_id=s.id ORDER BY position) c) choices FROM flow_steps s WHERE s.revision_id=? AND s.kind='question'").bind(row.revisionId).all<{ id: string; type: string; prompt: string; settings: string; choices: string }>()).results
    // Imports made before responses were matched by ID stored the row position instead.
    const byRow = await db.prepare('SELECT 1 FROM responses WHERE id=?').bind(responseId(row.flowId, '2')).first()
    return { flowId: row.flowId, digest: row.digest, title: row.title, matchable: !byRow, recognized, returning,
      hidden: (object(JSON.parse(row.settings || '{}')).hiddenFields ?? []).map((field: { id: string }) => field.id),
      structure: structure(row.title, steps.map(step => ({ ...step, settings: JSON.parse(step.settings || '{}'), choices: JSON.parse(step.choices) }))) }
  }))
}
