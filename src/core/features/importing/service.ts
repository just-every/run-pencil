import type { LinkPreviewAssets } from '../link-preview'
import { planD1ImportStream, prepareD1ImportStream, publishD1ImportPreparation, readD1ImportPreparation, resumeD1ImportStream, readD1ImportStream, undoD1ImportStream, upgradeD1ImportErasureIndex, resumeD1Import, undoD1Import, rollbackD1Import, readD1ImportJob, cancelD1NativeStaging, cancelD1ErasureStaging, d1RequestContext, type D1ImportContext } from '../../../base/import-kit/src/d1/index'
import { remaining } from '../../../base/import-kit/src/d1/budget'
import { ValidationError } from '../../shared/errors'
import manifest from '../../../../seed.json'
import { importTargetsFor } from './native'
import { mappingVersion, type ImportInput, type ImportReview } from './model'
import { jotformSource } from './jotform-source'
import { prepareImport } from './prepare'
import { earlierImports, erasedSources, overlaps, typeformScope } from './typeform-history'
import { sha256 } from '../../../base/import-kit/src/provenance/identity'
import { assertNoCredentials } from '../../../base/import-kit/src/provenance/credentials'
import { createCanonicalHasher } from '../../../base/import-kit/src/provenance/canonical-hash'
import { firstPreparationPlan } from './preparation-plan'
import { cancelPrivatePreparation, publishedCancellation, requireCancellationAuthority } from './cancellation'
/** `id` is the person's session. An agent acting for an operator has none: the agent door admits each call, and Stop still ends the work between batches. */
export type ImportActor = { id?: string; operatorId: string; workspaceId: string }
const agentAuthority = (actor: ImportActor) => ({ sql: `EXISTS (SELECT 1 FROM operators p JOIN operator_auth_links l ON l.operator_id = p.id JOIN oa_operators o ON o.id = l.auth_id WHERE p.id = ? AND p.workspace_id = ? AND o.status = 'active') AND NOT EXISTS (SELECT 1 FROM bs_settings WHERE singleton = 1 AND stopped <> 0)`, params: [actor.operatorId, actor.workspaceId] })
// HTTP callers supply the session already authenticated by native getSession, including
// local-key-gated dev sessions. This predicate rechecks live database authority on each batch.
export function importContext(database: D1Database, actor: ImportActor, namespace: string): D1ImportContext {
  return { destination: actor.workspaceId, namespace, mappingVersion, storage: { database, targets: importTargetsFor(actor.operatorId) }, batchSize: actor.id === undefined ? AGENT_BATCH : 10, maxBatches: 1, maxBatchBytes: 2 * 1024 * 1024, authorization: { principalId: actor.operatorId, predicate: () => actor.id === undefined ? agentAuthority(actor) : ({ sql: `EXISTS (SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id = s.operator_id JOIN operator_auth_links l ON l.auth_id = o.id JOIN operators p ON p.id = l.operator_id WHERE s.id = ? AND p.id = ? AND p.workspace_id = ? AND s.revoked_at IS NULL AND s.expires_at > unixepoch('subsec')*1000 AND s.operator_version = o.version AND o.status = 'active' AND s.kind IN ('native','dev'))`, params: [actor.id, actor.operatorId, actor.workspaceId] }) } }
}
/** One database query allowance for a caller that takes several steps in one request. */
export const importDatabase = (database: D1Database) => d1RequestContext(importContext(database, { operatorId: '', workspaceId: '' }, '')).storage.database as D1Database
const AGENT_BATCH = 50
async function requireReviewedPlan(prepared: ReturnType<typeof prepareImport>, context: D1ImportContext, fingerprint: string) {
  const plan = await planD1ImportStream(prepared.source, prepared.mapping, context)
  if (plan.fingerprint !== fingerprint) throw new ValidationError('The mapping changed. Review the new report before importing.')
  // The plan belongs only to this check; do not retain its pages beside preparation.
}
/** One answer with a key or password in its link stops the whole file. Say which rows, never what they hold. */
function credentialRefusal(error: unknown, prepared?: ReturnType<typeof prepareImport>) {
  if (!(error instanceof Error && /CREDENTIAL_IN_DURABLE/.test(error.message))) return error
  const places: string[] = []
  for (const record of prepared?.source.records ?? []) {
    try { assertNoCredentials(record.payload) } catch { places.push(record.kind === 'form' ? 'the form definition' : `row ${record.payload && (record.payload as { row: number }).row}`) }
    if (places.length === 10) break
  }
  return new ValidationError(`Pencil never keeps a link that carries a password, key or access token. ${places.length ? `Found in ${places.join(', ')}${places.length === 10 ? ' and perhaps more' : ''}. ` : ''}Remove that part of the link in the files, then review again. Nothing was written.`)
}
const readable = (input: ImportInput) => input.source === 'jotform' ? jotformSource(input) : input
export class FormImports {
  constructor(private readonly database: D1Database, private readonly actor: ImportActor, private readonly assets?: LinkPreviewAssets) {}
  /** What these files already did here. Files whose import was undone start again, and answers stored earlier are recognized. */
  private async history(input: ImportInput) {
    if (![undefined, 'typeform'].includes(input.source as undefined)) return {}
    const files = sha256(`${sha256(input.definition)}:${sha256(input.csv)}`), context = importContext(this.database, this.actor, 'history')
    for (let attempt = 0; ; attempt++) {
      const existing = await this.existing(typeformScope(attempt ? sha256(`${files}:again-${attempt}`) : files), context)
      if (!existing || existing.stream === 2) {
        const earlier = await earlierImports(this.database, this.actor.workspaceId, input)
        const running = earlier.length && await this.database.prepare(`SELECT s.id FROM ik_d1_streams s JOIN ik_d1_stream_pages p ON p.stream_id=s.id JOIN ik_jobs j ON j.id=p.job_id WHERE s.destination=? AND s.state<>'undoing' AND j.state NOT IN ('completed','undoing','undone','rolling_back','rolled_back') AND s.namespace IN (SELECT value FROM json_each(?)) LIMIT 1`).bind(this.actor.workspaceId, JSON.stringify(earlier.map(item => typeformScope(item.digest)))).first<{ id: string }>()
        if (running) throw new ValidationError(`Import ${running.id} of this form has not finished. Continue or undo it before bringing in another export.`)
        return { attempt, earlier, erased: await erasedSources(this.database, this.actor.workspaceId, input) }
      }
      if (existing.principal_id !== this.actor.operatorId || !['undone', 'rolled_back'].includes((await this.status(existing.id)).state)) return { attempt }
      // An erased person is still in the files. Those files stay undone, so they cannot bring that person back.
      const erased = await this.database.prepare('SELECT SUM(erased_records) AS n FROM ik_d1_stream_pages WHERE stream_id=?').bind(existing.id).first<{ n: number | null }>()
      if (erased?.n !== 0) return { attempt }
    }
  }
  private async prepared(given: ImportInput, releaseUpload?: () => void) {
    const input = readable(given), history = await this.history(input), payloadHasher = createCanonicalHasher()
    let prepared: ReturnType<typeof prepareImport> | undefined, context: ReturnType<typeof d1RequestContext>, plan
    try {
      prepared = prepareImport(input, this.actor.workspaceId, payloadHasher.hash, history)
      releaseUpload?.()
      context = d1RequestContext(importContext(this.database, this.actor, prepared.namespace))
      plan = await planD1ImportStream(prepared.source, prepared.mapping, context)
    } catch (error) { throw credentialRefusal(error, prepared) }
    finally { payloadHasher.clear() }
    const existing = await this.existing(prepared.namespace, context)
    const count = await context.storage.database.prepare('SELECT COUNT(*) AS count FROM flows WHERE workspace_id = ?').bind(this.actor.workspaceId).first<{ count: number }>()
    if (!existing && !prepared.joins && Number(count?.count) >= manifest.limits.flows.total) throw new ValidationError('Workspace flow limit reached. Nothing was written.')
    // This tells the reader about earlier imports only. It is no part of the reviewed plan, so it never changes the fingerprint.
    if (existing?.state !== 'completed' && (prepared.sourceName === 'google-forms' || prepared.sourceName === 'surveymonkey')) prepared.form.report.push(...await overlaps(context.storage.database, this.actor.workspaceId, prepared.sourceName, prepared.form, prepared.flowId, function* () { for (const record of prepared.source.records) if (record.kind === 'response') yield (record.payload as { submittedAt: string }).submittedAt }, prepared.google?.timeZone))
    const { source: _source, mapping: _mapping, effects: _effects, previewUpload: _previewUpload, ...review } = prepared
    return { ...review, context, plan, existing }
  }
  async review(input: ImportInput, releaseUpload?: () => void): Promise<ImportReview> {
    const p = await this.prepared(input, releaseUpload)
    const authority = p.context.authorization.predicate('read', this.actor.workspaceId)
    const pending = await p.context.storage.database.prepare(`SELECT fingerprint FROM ik_d1_staging WHERE destination=? AND principal_id=? AND namespace=? AND (${authority.sql}) UNION SELECT s.fingerprint FROM ik_d1_native_staging n JOIN ik_d1_stream_pages p ON p.job_id=n.job_id JOIN ik_d1_streams s ON s.id=p.stream_id WHERE n.destination=? AND n.principal_id=? AND s.namespace=? AND (${authority.sql}) LIMIT 1`).bind(this.actor.workspaceId, this.actor.operatorId, p.namespace, ...authority.params ?? [], this.actor.workspaceId, this.actor.operatorId, p.namespace, ...authority.params ?? []).first<{ fingerprint: string }>()
    return { ...(p.sourceName ? { source: p.sourceName, ...(p.signupPreview ? { signupPreview: p.signupPreview } : {}), ...(p.google ? { google: p.google } : {}) } : {}), plannedAt: p.plannedAt, fingerprint: p.plan.fingerprint, flowId: p.flowId, title: p.form.title, ...(p.form.settings ? { settings: p.form.settings } : {}), report: p.form.report, headers: p.headers, forbiddenColumns: p.forbiddenColumns, columns: p.columns, questions: p.form.steps.filter(s => s.kind === 'question'), rowErrors: p.rowErrors, responseCount: p.responseCount, ...(p.alreadyHere ? { alreadyHere: p.alreadyHere } : {}), ...(p.unfinished ? { unfinished: p.unfinished } : {}), ...(p.joins ? { joins: p.joins } : {}), answered: p.answered, lossRequired: p.form.report.some(i => i.state !== 'imported'), alreadyImported: p.existing?.state === 'completed', heldByOtherOperator: !!p.existing && p.existing.principal_id !== this.actor.operatorId, ...(p.existing && p.existing.principal_id === this.actor.operatorId ? { jobId: p.existing.id, jobState: p.existing.state } : {}), ...(pending ? { pendingCustody: pending.fingerprint } : {}) }
  }
  async commit(given: ImportInput, fingerprint: string, acknowledged: boolean, releaseUpload?: () => void) {
    if (!acknowledged) throw new ValidationError('Acknowledge the reported changes and losses before importing.')
    const input = readable(given), history = await this.history(input), payloadHasher = createCanonicalHasher()
    try {
      const p = prepareImport(input, this.actor.workspaceId, payloadHasher.hash, history)
      releaseUpload?.()
      if (!p.form.steps.some(step => step.kind === 'question')) throw new ValidationError('Choose at least one ordinary question before importing.')
      if (p.rowErrors.length) throw new ValidationError('Correct every CSV row error before importing. Nothing was written.')
      const context = d1RequestContext(importContext(this.database, this.actor, p.namespace))
      const existing = await this.existing(p.namespace, context)
      if (existing && existing.principal_id !== this.actor.operatorId) throw new ValidationError('These exact files already have an import by another operator. Nothing was created. The creating operator can resume or undo it.')
      if (existing && existing.stream !== 2) {
        const plan = await planD1ImportStream(p.source, p.mapping, context)
        if (plan.fingerprint !== fingerprint) throw new ValidationError('The mapping changed. Review the new report before importing.')
        return this.status(existing.id)
      }
      await requireReviewedPlan(p, context, fingerprint)
      const count = await context.storage.database.prepare('SELECT COUNT(*) AS count FROM flows WHERE workspace_id = ?').bind(this.actor.workspaceId).first<{ count: number }>()
      if (!existing && !p.joins && Number(count?.count) >= manifest.limits.flows.total) throw new ValidationError('Workspace flow limit reached. Nothing was written.')
      if(p.previewUpload){
        if(!this.assets)throw new ValidationError('Share image storage is unavailable.')
        await this.assets.save(this.actor.workspaceId,p.flowId,{hiddenFields:[],identityMode:'anonymous',linkPreview:{image:p.previewUpload}})
      }
      return await prepareD1ImportStream(p.source, p.mapping, { ...this.creationContext(context), reviewedFingerprint: fingerprint, operationKey: p.namespace })
    } catch (error) { throw credentialRefusal(error) }
    finally { payloadHasher.clear() }
  }
  private creationContext(context: D1ImportContext): D1ImportContext {
    // Only binding scalars and the current authority port cross awaited work.
    const namespace = context.namespace, principal = this.actor.operatorId, authorityPort = context.authorization
    return { ...context, authorization: { ...authorityPort, predicate(action, destination) {
      const authority = authorityPort.predicate(action, destination)
      return { sql: `(${authority.sql}) AND NOT EXISTS(SELECT 1 FROM ik_jobs WHERE destination=? AND namespace=? AND principal_id<>?) AND NOT EXISTS(SELECT 1 FROM ik_d1_streams WHERE destination=? AND namespace=? AND principal_id<>?) AND NOT EXISTS(SELECT 1 FROM ik_d1_staging WHERE destination=? AND namespace=? AND principal_id<>?)`, params: [...authority.params ?? [], destination, namespace, principal, destination, namespace, principal, destination, namespace, principal] }
    } } }
  }
  private existing(namespace: string, context: D1ImportContext) {
    return context.storage.database.prepare(`SELECT s.id, CASE WHEN NOT EXISTS(SELECT 1 FROM ik_d1_stream_pages p JOIN ik_jobs j ON j.id=p.job_id WHERE p.stream_id=s.id AND j.state<>'completed') THEN 'completed' WHEN s.state='undoing' AND NOT EXISTS(SELECT 1 FROM ik_d1_stream_pages p JOIN ik_jobs j ON j.id=p.job_id WHERE p.stream_id=s.id AND j.state NOT IN ('undone','rolled_back')) THEN 'undone' ELSE s.state END state,s.principal_id,1 stream FROM ik_d1_streams s WHERE s.destination=? AND s.namespace=? UNION ALL SELECT j.id,j.state,j.principal_id,0 stream FROM ik_jobs j WHERE j.destination=? AND j.namespace=? AND NOT EXISTS(SELECT 1 FROM ik_d1_stream_pages p WHERE p.job_id=j.id) UNION ALL SELECT id,CASE WHEN sealed_revision=revision AND EXISTS(SELECT 1 FROM ik_d1_preparation_receipts r WHERE r.stage_id=ik_d1_staging.id) THEN 'preparing' ELSE 'preparation-interrupted' END,principal_id,2 stream FROM ik_d1_staging WHERE destination=? AND namespace=? LIMIT 1`).bind(this.actor.workspaceId, namespace, this.actor.workspaceId, namespace, this.actor.workspaceId, namespace).first<{ id: string; state: string; principal_id: string; stream: number }>()
  }
  private async context(id: string) {
    const row = await this.database.prepare(`SELECT namespace,1 stream,fingerprint,total,operation_key,NULL generation FROM ik_d1_streams WHERE id=? AND destination=? AND principal_id=? UNION ALL SELECT namespace,0 stream,fingerprint,total,operation_key,NULL generation FROM ik_jobs j WHERE id=? AND destination=? AND principal_id=? AND NOT EXISTS(SELECT 1 FROM ik_d1_stream_pages p WHERE p.job_id=j.id) UNION ALL SELECT namespace,2 stream,fingerprint,total,operation_key,generation FROM ik_d1_staging WHERE id=? AND destination=? AND principal_id=? LIMIT 1`).bind(id,this.actor.workspaceId,this.actor.operatorId,id,this.actor.workspaceId,this.actor.operatorId,id,this.actor.workspaceId,this.actor.operatorId).first<{ namespace: string; stream: number; fingerprint: string; total: number; operation_key: string; generation: string }>()
    if (!row) throw new ValidationError('Import not found for this operator.')
    return { context: importContext(this.database,this.actor,row.namespace), stream: row.stream, row }
  }
  async upgradeErasureIndex() { return upgradeD1ImportErasureIndex(importContext(this.database, this.actor, 'erasure-index-upgrade')) }
  async cancelStaging(fingerprint: string) {
    const context = d1RequestContext(importContext(this.database, this.actor, 'staging-cancellation')), db = context.storage.database
    const authority = context.authorization.predicate('create', this.actor.workspaceId)
    await requireCancellationAuthority(context)
    const stage = await db.prepare(`SELECT id,generation,namespace,operation_key FROM ik_d1_staging WHERE destination=? AND principal_id=? AND fingerprint=? AND (${authority.sql})`).bind(this.actor.workspaceId, this.actor.operatorId, fingerprint, ...authority.params ?? []).first<{ id: string; generation: string; namespace: string; operation_key: string }>()
    if (stage) {
      const job = await cancelPrivatePreparation({ ...context, namespace: stage.namespace }, fingerprint, stage.operation_key, stage)
      if (job) return { cancelled: false as const, job }
    }
    const native = (await db.prepare(`SELECT DISTINCT n.job_id,n.namespace,n.action FROM ik_d1_native_staging n JOIN ik_d1_stream_pages p ON p.job_id=n.job_id JOIN ik_d1_streams s ON s.id=p.stream_id WHERE n.destination=? AND n.principal_id=? AND s.fingerprint=? AND (${authority.sql})`).bind(this.actor.workspaceId,this.actor.operatorId,fingerprint,...authority.params ?? []).all<{job_id:string;namespace:string;action:string}>()).results
    for (const row of native) await (row.action === 'erase' ? cancelD1ErasureStaging : cancelD1NativeStaging)(row.job_id,{...context,namespace:row.namespace})
    const job = await publishedCancellation(context, fingerprint, stage ? { namespace: stage.namespace, operationKey: stage.operation_key } : undefined)
    return job ? { cancelled: false as const, job } : { cancelled: true as const }
  }
  async status(id: string) {
    const { context, stream } = await this.context(id)
    if (stream === 2) return readD1ImportPreparation(id, context)
    return stream ? readD1ImportStream(id,context) : readD1ImportJob(id,context)
  }
  async resume(id: string) {
    const { context, stream } = await this.context(id)
    if (stream === 2) { const scope = d1RequestContext(this.creationContext(context)); await publishD1ImportPreparation(id, scope); return resumeD1ImportStream(id, scope) }
    return stream ? resumeD1ImportStream(id,context) : resumeD1Import(id,context)
  }
  async undo(id: string) {
    const { context, stream, row } = await this.context(id)
    if (stream === 2) {
      const job = await cancelPrivatePreparation(d1RequestContext(context), row.fingerprint, row.operation_key, { id, generation: row.generation })
      return job ?? { id, expectedFingerprint: row.fingerprint, state: 'cancelled' as const, checkpoint: 0, total: row.total, error: null }
    }
    if (stream) {
      const later = await this.laterImport(id)
      if (later) throw new ValidationError(`Import ${later} added answers to this form afterwards. Undo that import first. Nothing was changed.`)
      return undoD1ImportStream(id,context)
    }
    const job = await readD1ImportJob(id,context)
    return job.state === 'completed' || job.state === 'undoing' || job.state === 'undone' ? undoD1Import(id,context) : rollbackD1Import(id,context)
  }
  /** An import that created the form cannot be taken back from under answers a later import added to it. */
  private async laterImport(id: string) {
    const row = await this.database.prepare(`SELECT p.stream_id id FROM ik_provenance v JOIN ik_d1_stream_pages p ON p.job_id=v.job_id JOIN form_import_targets t ON t.target_id=v.target_id
      WHERE v.reversed=0 AND p.stream_id<>?1 AND t.kind='response' AND t.flow_id IN (SELECT t2.target_id FROM ik_provenance f JOIN ik_d1_stream_pages q ON q.job_id=f.job_id JOIN form_import_targets t2 ON t2.target_id=f.target_id WHERE q.stream_id=?1 AND f.reversed=0 AND t2.kind='form') LIMIT 1`).bind(id).first<{ id: string }>()
    return row?.id
  }
  /** Whether the form an import created was edited or published since. Undo would then take its answers and leave the form. */
  async editedSince(id: string) {
    return !!await this.database.prepare(`SELECT 1 FROM ik_provenance v JOIN ik_d1_stream_pages p ON p.job_id=v.job_id JOIN flows f ON f.id=v.target_id WHERE p.stream_id=? AND v.reversed=0 AND f.workspace_id=? AND (f.draft_version<>0 OR f.status<>'draft') LIMIT 1`).bind(id, this.actor.workspaceId).first()
  }
  /** Which form an import creates or adds to, read from its stored plan so an approval can name it. `held` counts the records it still has here, the form itself included. */
  async describe(id: string): Promise<{ flowId: string | null; title: string; createsForm: boolean; held: number; answers: number; broughtInAt: string | null }> {
    const { context, stream } = await this.context(id)
    let flowId: string | undefined, title: string | undefined, createsForm = false, held = 0, answers = 0, broughtInAt: string | null = null
    if (stream === 2) {
      const plan = await firstPreparationPlan(id, context)
      const values = plan?.entries.flatMap(entry => entry.effects.map(effect => ({ kind: effect.targetKind, value: effect.value as { flowId: string; tables: Record<string, { title: string }[]> } }))) ?? []
      const form = values.find(item => item.kind === 'form')
      flowId = values[0]?.value.flowId; title = form?.value.tables.flows[0]?.title; createsForm = !!form
    } else {
      const row = await this.database.prepare(`SELECT t.flow_id flowId,MAX(t.kind='form') form,SUM(v.reversed=0) held,SUM(v.reversed=0 AND t.kind='response') answers,MIN(t.committed_at) broughtInAt FROM ik_provenance v JOIN form_import_targets t ON t.target_id=v.target_id WHERE v.job_id IN (SELECT job_id FROM ik_d1_stream_pages WHERE stream_id=?1 UNION ALL SELECT ?1)`).bind(id).first<{ flowId: string | null; form: number; held: number | null; answers: number | null; broughtInAt: string | null }>()
      flowId = row?.flowId ?? undefined; createsForm = row?.form === 1
      held = row?.held ?? 0; answers = row?.answers ?? 0; broughtInAt = row?.broughtInAt ?? null
    }
    if (!title && flowId) title = (await this.database.prepare('SELECT title FROM flows WHERE id=? AND workspace_id=?').bind(flowId, this.actor.workspaceId).first<{ title: string }>())?.title
    return { flowId: flowId ?? null, title: title ?? 'Imported form', createsForm, held, answers, broughtInAt }
  }
  /** Database queries this request may still make, when created with importDatabase. */
  queriesLeft() { return remaining(importContext(this.database, this.actor, '')) }
  async list() {
    const context = importContext(this.database,this.actor,'history'), authority=context.authorization.predicate('read',this.actor.workspaceId)
    if (!await this.database.prepare(`SELECT 1 WHERE ${authority.sql}`).bind(...authority.params!).first()) throw new ValidationError('Current operator session required.')
    const jobs=(await this.database.prepare(`SELECT id FROM ik_d1_streams WHERE destination=? AND principal_id=? UNION ALL SELECT id FROM ik_jobs j WHERE destination=? AND principal_id=? AND NOT EXISTS(SELECT 1 FROM ik_d1_stream_pages p WHERE p.job_id=j.id) UNION ALL SELECT id FROM ik_d1_staging WHERE destination=? AND principal_id=?`).bind(this.actor.workspaceId,this.actor.operatorId,this.actor.workspaceId,this.actor.operatorId,this.actor.workspaceId,this.actor.operatorId).all<{id:string}>()).results
    return Promise.all(jobs.map(job=>this.status(job.id)))
  }
}
