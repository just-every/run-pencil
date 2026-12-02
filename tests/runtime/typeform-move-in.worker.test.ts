import { applyD1Migrations, env, reset, type D1Migration } from 'cloudflare:test'
import { beforeEach, expect, test } from 'vitest'
import { createWorkerApp } from '../../src/core/app/worker'
import { parseCsv } from '../../src/core/features/importing/csv'
import { importContext } from '../../src/core/features/importing/service'
import { prepareImport } from '../../src/core/features/importing/prepare'
import { prepareD1ImportStream } from '../../src/base/import-kit/src/d1/index'
import { stableId } from '../../src/core/features/importing/fields'
import { analysisHttp } from './analysis-fixture'
import workshopDefinition from '../fixtures/typeform-move-in/workshop.form.json?raw'
import workshopCsv from '../fixtures/typeform-move-in/workshop.responses.csv?raw'
import pilotDefinition from '../fixtures/typeform-move-in/winter-pilot.form.json?raw'
import pilotCsv from '../fixtures/typeform-move-in/winter-pilot.responses.csv?raw'
import workspaceSource from '../fixtures/typeform-move-in/workspace.json'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeEach(async () => {
  await reset()
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
})

const imports = '/api/app/imports'
const roster = `${imports}/typeform/workspace`
const count = (sql: string, ...bindings: string[]) => env.DB.prepare(sql).bind(...bindings).first<number>('n')
async function json(response: Response) {
  expect(response.status, await response.clone().text()).toBe(200)
  return response.json() as Promise<any>
}

test('Typeform results files reconcile to native history, with exact replay and named losses', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const before = await f.call(imports).then(json)
  const invalid = { source: 'typeform', definition: workshopDefinition, csv: workshopCsv.replace(',0,1,Thanks', ',0,unexpected,Thanks') }
  const rejection = await f.call(`${imports}/review`, invalid).then(json)
  expect(rejection.typeform.responses).toEqual({ input: 240, ready: 239, rejected: 1 })
  expect(rejection.rowErrors).toEqual([expect.objectContaining({ row: 2, column: 'Would you return?' })])
  expect((await f.call(`${imports}/commit`, { ...invalid, plannedAt: rejection.plannedAt, fingerprint: rejection.fingerprint, acknowledged: true })).status).toBe(400)
  expect(await f.call(imports).then(json)).toEqual(before)

  const fixtures = [
    { definition: workshopDefinition, csv: workshopCsv, responses: 240, questions: 7, sample: [0, 1, 2, 3] },
    { definition: pilotDefinition, csv: pilotCsv, responses: 128, questions: 3, sample: [0] },
  ]
  for (const fixture of fixtures) {
    const source = { source: 'typeform', definition: fixture.definition, csv: fixture.csv }
    const review = await f.call(`${imports}/review`, source).then(json)
    expect(review.typeform.responses).toEqual({ input: fixture.responses, ready: fixture.responses, rejected: 0 })
    expect(review.rowErrors).toEqual([])
    expect(review.questions).toHaveLength(fixture.questions)
    const columns = review.typeform.columns
    expect(columns).toContainEqual(expect.objectContaining({ column: 0, nonblank: fixture.responses, skipped: true, reason: expect.stringMatching(/source response ID/) }))
    expect(columns).toContainEqual(expect.objectContaining({ column: 3, nonblank: fixture.responses, skipped: true, reason: expect.stringMatching(/network\/IP/) }))
    if (fixture.questions === 3) {
      expect(columns).toContainEqual(expect.objectContaining({ column: 7, nonblank: 12, skipped: true, reason: expect.stringMatching(/No native question/) }))
      expect(columns).toContainEqual(expect.objectContaining({ column: 8, nonblank: 16, skipped: true, reason: expect.stringMatching(/deleted or renamed/) }))
    }
    const commit = { ...source, columns: review.columns, plannedAt: review.plannedAt, fingerprint: review.fingerprint, acknowledged: true }
    let job = await f.call(`${imports}/commit`, commit).then(json)
    for (let tries = 0; tries < 40 && job.state !== 'completed'; tries++) job = await f.call(`${imports}/${job.id}/resume`, {}).then(json)
    expect(job).toMatchObject({ state: 'completed', checkpoint: fixture.responses + 1, total: fixture.responses + 1 })
    const ledgerPath = `/api/app/flows/${review.flowId}/ledger?source=imported`
    const ledger = await f.call(ledgerPath).then(json)
    expect(ledger.total).toBe(fixture.responses)
    expect(await count(`SELECT count(*) n FROM response_answers a JOIN responses r ON r.id=a.response_id WHERE r.flow_id=?`, review.flowId)).toBe(review.typeform.answers)
    expect(await count(`SELECT count(*) n FROM responses WHERE flow_id=? AND notification_eligible=0 AND participant_id IS NULL`, review.flowId)).toBe(fixture.responses)
    expect(await count(`SELECT count(*) n FROM response_outbox event JOIN responses r ON r.id=event.response_id WHERE r.flow_id=?`, review.flowId)).toBe(0)

    const [, ...rows] = parseCsv(fixture.csv).rows
    const oldest = await f.call(`${ledgerPath}&offset=${fixture.responses - 5}`).then(json)
    for (const index of fixture.sample) {
      const original = rows[index], id = stableId(review.flowId, `response-${index + 2}`)
      const imported = oldest.responses.find((response: any) => response.id === id)
      expect(imported).toMatchObject({
        source: 'imported', startedAt: new Date(original[1].replace(' ', 'T') + 'Z').toISOString(),
        completedAt: new Date(original[2].replace(' ', 'T') + 'Z').toISOString(),
      })
      const answer = (label: string) => imported.answers.find((value: any) => value.label === label)?.value
      expect(answer('Your name')).toBe(original[4])
      if (fixture.questions === 7) {
        expect(answer('Email address for this response')).toBe(original[5] || undefined)
        expect(answer('What happened on your visit?')).toBe(original[6])
        const steps = review.questions.find((question: any) => question.sourceId === 'services')
        const selected = original.slice(7, 10).filter(Boolean)
        expect(answer('What did you use?')).toEqual(selected.length ? steps.choices.filter((choice: any) => selected.includes(choice.label)).map((choice: any) => choice.id) : undefined)
        expect(answer('Visit date')).toBe(original[10])
        expect(answer('How likely are you to recommend us?')).toBe(Number(original[11]))
        expect(answer('Would you return?')).toBe(original[12] === '1')
      } else {
        expect(answer('How could we improve the pilot?')).toBe(original[5])
        expect(answer('Email address for this response')).toBe(original[6])
        expect(answer('Attach a photo of the issue')).toBeUndefined()
        expect(answer('Which temporary locker did you use?')).toBeUndefined()
      }
    }
    expect(await f.call(`${imports}/review`, source).then(json)).toMatchObject({ alreadyImported: true, jobId: job.id })
    expect(await f.call(`${imports}/commit`, commit).then(json)).toMatchObject({ id: job.id, state: 'completed', checkpoint: fixture.responses + 1 })
    const replay = await f.call(ledgerPath).then(json)
    expect(replay.responses).toEqual(ledger.responses)
    expect(replay.total).toBe(ledger.total)
  }
})

test('only an owner can apply a reviewed Typeform roster and no invitation is issued', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const workspace = structuredClone(workspaceSource)
  workspace.members[0] = { email: `${f.operatorId}@operators.example.test`, role: 'owner', name: 'Analyst' }
  const source = { workspace: JSON.stringify(workspace), activeOwners: [1, 2, 3, 4] }
  const anonymous = createWorkerApp(undefined, f.platform)
  expect((await anonymous.request(`http://localhost${roster}/review`, { method: 'POST', headers: { Origin: 'http://localhost', Host: 'localhost' } })).status).toBe(401)
  const initial = await f.call('/api/app/operators').then(json)
  const effects = () => Promise.all(['oa_tokens', 'oa_sessions', 'mail_deliveries', 'notification_deliveries', 'rer_mail_development_outbox', 'distribution_contacts'].map(table => count(`SELECT count(*) n FROM ${table}`)))
  const beforeEffects = await effects()
  const review = await f.call(`${roster}/review`, source).then(json)
  expect(review.counts).toEqual({ input: 8, ready: 3, existing: 1, unsupported: 4, added: 0 })
  expect(review.rows[4].reason).toContain('Can edit or Can view')
  expect(review.rows[7].reason).toContain('invitation status')
  expect(await f.call('/api/app/operators').then(json)).toEqual(initial)

  const commit = { ...source, fingerprint: review.fingerprint, acknowledged: true }
  expect((await f.call(`${roster}/commit`, { ...commit, activeOwners: [1, 2] })).status).toBe(409)
  const applied = await f.call(`${roster}/commit`, commit).then(json)
  expect(applied.counts).toEqual({ input: 8, ready: 0, existing: 1, unsupported: 4, added: 3 })
  expect(await f.call('/api/app/operators').then(json)).toHaveLength(4)
  for (const row of applied.rows.filter((row: any) => row.state === 'added')) {
    const person = workspace.members[row.row - 1]
    const destination = await env.DB.prepare(`SELECT o.role,o.status,p.display_name,p.email FROM operators p
      JOIN operator_auth_links l ON p.id=l.operator_id JOIN oa_operators o ON o.id=l.auth_id WHERE p.id=?`).bind(row.operatorId).first()
    expect(destination).toEqual({ role: 'owner', status: 'active', display_name: person.name, email: person.email })
  }
  expect(await effects()).toEqual(beforeEffects)
  const replay = await f.call(`${roster}/review`, { ...source, workspace: JSON.stringify(workspace, null, 2) }).then(json)
  expect(replay.counts).toEqual({ input: 8, ready: 0, existing: 4, unsupported: 4, added: 0 })
  expect(await f.call(`${roster}/commit`, { ...source, fingerprint: replay.fingerprint, acknowledged: true }).then(json)).toMatchObject({ counts: replay.counts })
  expect(await effects()).toEqual(beforeEffects)
  expect(await count("SELECT count(*) n FROM audit_entries WHERE kind='typeform.workspace_roster_imported' AND workspace_id=?", f.workspaceId)).toBe(1)

  const removed = applied.rows[1].operatorId
  expect((await f.call(`/api/app/operators/${removed}`, {}, 'DELETE')).status).toBe(204)
  const afterRemoval = await f.call(`${roster}/review`, source).then(json)
  expect(afterRemoval.rows[1]).toMatchObject({ state: 'unsupported', reason: expect.stringMatching(/Removed access/) })
  await f.call(`${roster}/commit`, { ...source, fingerprint: afterRemoval.fingerprint, acknowledged: true }).then(json)
  expect(await f.call('/api/app/operators').then(json)).toHaveLength(3)

  // The same authenticated product operator loses the roster door when the
  // native role changes, even if they acquire a fresh, version-matched session.
  await env.DB.prepare("UPDATE oa_operators SET role='member' WHERE id=?").bind(f.operatorId).run()
  await env.DB.prepare("UPDATE oa_sessions SET operator_version=2 WHERE operator_id=?").bind(f.operatorId).run()
  expect((await f.call(`${roster}/review`, source)).status).toBe(403)
  expect((await f.call(`${roster}/commit`, commit)).status).toBe(403)
  expect(await effects()).toEqual(beforeEffects)
})

test('a commit matching only existing owners survives subsequent removal', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const member = { ...workspaceSource.members[1], email: 'existing-only@example.test' }, now = new Date().toISOString()
  const id = '01KZZ0QG00R9WERB4T2S738500'
  await env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .bind(id, f.workspaceId, member.email, member.name, now, now).run()
  const source = { workspace: JSON.stringify({ id: workspaceSource.id, members: [member] }), activeOwners: [1] }
  const review = await f.call(`${roster}/review`, source).then(json)
  expect(review.rows).toEqual([{ row: 1, state: 'existing', operatorId: id }])
  await f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: review.fingerprint }).then(json)
  expect((await f.call(`/api/app/operators/${id}`, {}, 'DELETE')).status).toBe(204)
  const replay = await f.call(`${roster}/review`, source).then(json)
  expect(replay.rows[0].state).toBe('unsupported')
  await f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: replay.fingerprint }).then(json)
  expect(await count('SELECT count(*) n FROM operators WHERE workspace_id=? AND email=?', f.workspaceId, member.email)).toBe(0)
})

test('later confirmation carries a previously unconfirmed owner on the same roster', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const workspace = JSON.stringify({ id: workspaceSource.id, members: workspaceSource.members.slice(1, 3).map((member, index) => ({
    ...member, email: `confirmed-${index}@example.test`,
  })) })
  const apply = async (activeOwners: number[]) => {
    const source = { workspace, activeOwners }
    const review = await f.call(`${roster}/review`, source).then(json)
    return f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: review.fingerprint }).then(json)
  }
  expect((await apply([1])).counts).toMatchObject({ added: 1, unsupported: 1 })
  expect((await apply([1, 2])).counts).toMatchObject({ existing: 1, added: 1, unsupported: 0 })
  expect((await apply([1, 2])).counts).toMatchObject({ existing: 2, added: 0 })
})

test('numeric history refuses changed precision and keeps representable decimal amounts', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const definition = JSON.stringify({ title: 'Invoices', fields: [{ ref: 'amount', type: 'number', title: 'Amount' }] })
  const amounts = ['9007199254740993', '12.3400000000000001', '0.30', '1000000000000000000000', '0.0000001']
  const source = { definition, csv: 'Amount,Submit Date\n' + amounts.map(amount => `${amount},2026-01-01 00:00:00`).join('\n') }
  const review = await f.call(`${imports}/review`, source).then(json)
  expect(review.typeform.responses).toEqual({ input: 5, ready: 3, rejected: 2 })
  expect(review.rowErrors.map((error: any) => [error.row, error.column])).toEqual([[2, 'Amount'], [3, 'Amount']])
  expect((await f.call(`${imports}/commit`, { ...source, plannedAt: review.plannedAt, fingerprint: review.fingerprint, acknowledged: true })).status).toBe(400)
})

test('an exact Typeform option label takes precedence over an unchecked marker', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const definition = JSON.stringify({ title: 'Flags', fields: [{ ref: 'flags', type: 'multiple_choice', title: 'Flags',
    properties: { allow_multiple_selection: true, choices: [{ ref: 'zero', label: '0' }, { ref: 'negative', label: 'false' }] } }] })
  const source = { definition, csv: '0,false,Submit Date\n0,false,2026-01-01 00:00:00' }
  const review = await f.call(`${imports}/review`, source).then(json)
  expect(review.typeform.answers).toBe(1)
  let job = await f.call(`${imports}/commit`, { ...source, plannedAt: review.plannedAt, fingerprint: review.fingerprint, acknowledged: true }).then(json)
  while (job.state !== 'completed') job = await f.call(`${imports}/${job.id}/resume`, {}).then(json)
  const ledger = await f.call(`/api/app/flows/${review.flowId}/ledger?source=imported`).then(json)
  expect(ledger.responses[0].answers[0].value).toEqual(review.questions[0].choices.map((choice: any) => choice.id))
})

test('prepared and completed Typeform jobs bind replay to the reviewed answer mapping', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const source = { definition: JSON.stringify({ title: 'Review binding', fields: [
    { ref: 'first', title: 'First', type: 'short_text' }, { ref: 'second', title: 'Second', type: 'short_text' },
  ] }), csv: 'First,Second,Submit Date\na,b,2026-01-01 00:00:00' }
  const review = await f.call(`${imports}/review`, source).then(json)
  let job = await f.call(`${imports}/commit`, { ...source, plannedAt: review.plannedAt, fingerprint: review.fingerprint, acknowledged: true }).then(json)
  const swapped = review.columns.map((column: any) => ({ ...column, target: review.columns[[1, 0, 2][column.column]].target }))
  const verify = async () => {
    const wrong = await f.call(`${imports}/review`, { ...source, columns: swapped }).then(json)
    expect(wrong.typeform.responses).toEqual(review.typeform.responses)
    expect(wrong.typeform.answers).toBe(review.typeform.answers)
    expect(wrong.typeform.replayMapping).toBe('different')
    expect((await f.call(`${imports}/commit`, { ...source, columns: swapped, plannedAt: wrong.plannedAt, fingerprint: wrong.fingerprint, acknowledged: true })).status).toBe(409)
    const same = await f.call(`${imports}/review`, source).then(json)
    expect(same.typeform.replayMapping).toBe('matched')
  }
  await verify()
  while (job.state !== 'completed') job = await f.call(`${imports}/${job.id}/resume`, {}).then(json)
  await verify()
  const ledger = await f.call(`/api/app/flows/${review.flowId}/ledger?source=imported`).then(json)
  expect(ledger.responses[0].answers.map((a: any) => [a.label, a.value])).toEqual([['First', 'a'], ['Second', 'b']])
})

test('refreshing the source workspace roster keeps removed access revoked', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const departed = { email: 'removed-owner@example.test', name: 'Former owner', role: 'owner' }
  const arriving = { email: 'new-owner@example.test', name: 'New owner', role: 'owner' }
  const apply = async (members: typeof departed[]) => {
    const source = { workspace: JSON.stringify({ id: 'refreshable', members }), activeOwners: members.map((_, index) => index + 1) }
    const review = await f.call(`${roster}/review`, source).then(json)
    return f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: review.fingerprint }).then(json)
  }
  const first = await apply([departed])
  expect((await f.call(`/api/app/operators/${first.rows[0].operatorId}`, {}, 'DELETE')).status).toBe(204)
  const refreshed = await apply([arriving, departed])
  expect(refreshed.rows.map((row: any) => row.state)).toEqual(['added', 'unsupported'])
  expect(await count('SELECT count(*) n FROM operators WHERE workspace_id=? AND email=?', f.workspaceId, departed.email)).toBe(0)
})

test('roster review accounts for an occupied legacy email without reading another workspace profile', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const other = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const email = 'legacy-occupant@example.test', id = '01KZZ1QG00R9WERB4T2S738501', now = new Date().toISOString()
  await env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .bind(id, other.workspaceId, email, 'Private legacy name', now, now).run()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM operator_auth_links WHERE operator_id=?').bind(id),
    env.DB.prepare('DELETE FROM oa_operators WHERE id=?').bind(id),
  ])
  const source = { workspace: JSON.stringify({ id: 'legacy', members: [{ email, name: 'Source owner', role: 'owner' }] }), activeOwners: [1] }
  const review = await f.call(`${roster}/review`, source).then(json)
  expect(review.rows[0]).toMatchObject({ state: 'unsupported' })
  expect(JSON.stringify(review)).not.toContain('Private legacy name')
  expect(JSON.stringify(review)).not.toContain(id)
  await f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: review.fingerprint }).then(json)
  expect(await count('SELECT count(*) n FROM operators WHERE workspace_id=? AND email=?', f.workspaceId, email)).toBe(0)
  expect(await count('SELECT count(*) n FROM operators WHERE workspace_id=? AND id=?', other.workspaceId, id)).toBe(1)
})

test('an older aggregate receipt cannot authorize a missing owner in a refreshed roster', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  await env.DB.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
    VALUES(?,?,'typeform.workspace_roster_imported',?,'typeform_workspace',?,'{"added":1,"input":2}',?)`)
    .bind(crypto.randomUUID(), f.workspaceId, f.operatorId, 'a'.repeat(64), new Date().toISOString()).run()
  const member = { name: 'Earlier owner', email: 'old-receipt@example.test', role: 'owner' }
  const source = { workspace: JSON.stringify({ id: 'refreshed', members: [member] }), activeOwners: [1] }
  const review = await f.call(`${roster}/review`, source).then(json)
  expect(review.rows[0].state).toBe('unsupported')
  await f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: review.fingerprint }).then(json)
  expect(await count('SELECT count(*) n FROM operators WHERE workspace_id=? AND email=?', f.workspaceId, member.email)).toBe(0)
})

test('old native jobs verify against the original plan and refuse a different replay', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const source = { definition: JSON.stringify({ title: 'Earlier import', fields: [{ ref: 'a', title: 'A', type: 'short_text' }] }),
    csv: 'A,Submit Date\nold,2026-01-01 00:00:00', plannedAt: '2026-01-02T00:00:00.000Z' }
  const review = await f.call(`${imports}/review`, source).then(json)
  const prepared = prepareImport(source, f.workspaceId)
  const id = (await env.DB.prepare('SELECT id FROM oa_sessions WHERE operator_id=?').bind(f.operatorId).first<string>('id'))!
  const context = importContext(env.DB, { id, workspaceId: f.workspaceId, operatorId: f.operatorId }, prepared.namespace)
  const original = await prepareD1ImportStream(prepared.source, prepared.mapping, {
    ...context, operationKey: prepared.namespace, reviewedFingerprint: review.fingerprint,
  })
  let job = await f.call(`${imports}/${original.id}/resume`, {}).then(json)
  while (job.state !== 'completed') job = await f.call(`${imports}/${job.id}/resume`, {}).then(json)
  const current = await f.call(`${imports}/review`, { definition: source.definition, csv: source.csv }).then(json)
  expect(current.typeform.originalPlannedAt).toBe(source.plannedAt)
  const verified = await f.call(`${imports}/review`, { ...source, plannedAt: current.typeform.originalPlannedAt }).then(json)
  expect(verified.typeform.replayMapping).toBe('matched')
  const different = { ...source, columns: [{ column: 0, target: 'skip' }, { column: 1, target: 'submittedAt' }] }
  const changed = await f.call(`${imports}/review`, different).then(json)
  expect(changed.typeform.replayMapping).toBe('different')
  expect((await f.call(`${imports}/commit`, { ...different, fingerprint: changed.fingerprint, acknowledged: true })).status).toBe(409)
})

test('a workspace-only grant cannot create an installation-wide owner on a shared database', async () => {
  const f = await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  const member = { name: 'Workspace owner', email: 'shared-instance-owner@example.test', role: 'owner' }
  const source = { workspace: JSON.stringify({ id: 'shared-source', members: [member] }), activeOwners: [1] }
  const dedicated = await f.call(`${roster}/review`, source).then(json)
  expect(dedicated.counts.ready).toBe(1)
  await analysisHttp({ AI_ENABLED: 'false', SEED_SAMPLE_DATA: 'false' })
  expect((await f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: dedicated.fingerprint })).status).toBe(409)
  const review = await f.call(`${roster}/review`, source).then(json)
  expect(review.counts).toMatchObject({ input: 1, ready: 0, unsupported: 1 })
  await f.call(`${roster}/commit`, { ...source, acknowledged: true, fingerprint: review.fingerprint }).then(json)
  expect(await count('SELECT count(*) n FROM oa_operators WHERE email=?', member.email)).toBe(0)
})
