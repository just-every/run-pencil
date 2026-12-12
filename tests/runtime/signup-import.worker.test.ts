import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import { signupCsv, signupInput } from '../fixtures/form-import/signup'
import { counts, googleHttp } from './google-import-http'
import { allStoredData } from './import-privacy-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

contract(['IMPORT-001', 'IMPORT-002', 'IMPORT-003', 'IMPORT-004'], 'signup CSV keeps historical answers private, inert and reversible independently of later responses', async () => {
  const owner = await googleHttp()
  const reviewPath = '/api/app/imports/review', commitPath = '/api/app/imports/commit'
  expect((await owner.call(reviewPath, signupInput, { auth: false })).status).toBe(401)
  const before = await counts()
  for (const change of [{ definition: '{"fields":[]}' }, { csv: 'email,created_at' }, { csv: '' }]) {
    expect((await owner.call(reviewPath, { ...signupInput, ...change })).status).toBe(400)
  }
  const bad = { ...signupInput, csv: signupCsv + '\n,,,2026-06-14T09:00:00Z,,\ninvalid,,,yesterday,,' }
  const invalid = await owner.review(bad)
  expect(invalid.rowErrors).toEqual(expect.arrayContaining([
    expect.objectContaining({ row: 4, column: 'Work email', message: 'Map a nonempty work email for each signup.' }),
    expect.objectContaining({ row: 5, column: 'Work email', message: 'Enter a valid email address.' }),
    expect.objectContaining({ row: 5, column: 'created_at', message: 'Expected an ISO timestamp or UTC export date.' }),
    expect.objectContaining({ row: 5, column: 'Submission time' }),
  ]))
  expect((await owner.call(commitPath, { ...bad, plannedAt: invalid.plannedAt, fingerprint: invalid.fingerprint, acknowledged: true })).status).toBe(400)
  const review = await owner.review(signupInput)
  expect(review.signupPreview?.map(row => row.submittedAt)).toEqual(['2026-06-12T00:30:00.000Z', '2026-06-13T09:15:00.000Z'])
  const [email, company, code, source] = review.questions
  expect(review.signupPreview?.map(row => row.answers)).toEqual([
    { [email.id]: 'ava@example.test', [company.id]: 'Harbor, Inc.', [code.id]: '0042', [source.id]: 'Conference' },
    { [email.id]: 'bo@example.test', [source.id]: 'Newsletter' },
  ])
  const changed = review.columns.map(col => col.target === company.id ? { ...col, target: 'skip' } : col)
  const collision = review.columns.map(col => col.target === company.id ? { ...col, target: email.id } : col)
  const duplicate = await owner.review({ ...signupInput, columns: collision })
  expect(duplicate.responseCount).toBe(0)
  expect(duplicate.rowErrors).toEqual([2, 3].map(row => ({ row, column: 'company', message: 'More than one column maps to this answer.' })))
  const payload = { ...signupInput, plannedAt: review.plannedAt, fingerprint: review.fingerprint }
  expect((await owner.call(commitPath, { ...payload, acknowledged: false })).status).toBe(400)
  expect((await owner.call(commitPath, { ...payload, acknowledged: true, columns: changed })).status).toBe(400)
  expect(await counts()).toEqual(before)
  const { job } = await owner.commit(signupInput, review)
  const after = await counts()
  for (const table of ['distribution_contacts', 'invitation_participants', 'respondent_sessions', 'response_outbox', 'mail_deliveries', 'local_mail_outbox', 'revision_metric_counters', 'notification_deliveries', 'notification_attempts', 'confirmation_deliveries']) {
    expect(after[table], table).toBe(before[table])
  }
  const retry = await owner.commit(signupInput)
  expect(retry.report.alreadyImported).toBe(true)
  expect(retry.job.id).toBe(job.id)
  expect(await counts()).toEqual(after)
  expect(await allStoredData()).not.toContain('192.0.2.83')
  const path = `/api/app/flows/${review.flowId}`
  const draft = await (await owner.call(path + '/draft')).json() as { flow: { slug: string; status: string } }
  expect(draft.flow).toMatchObject({ status: 'draft', currentPublishedRevisionId: null })
  expect((await owner.call('/api/public/flows/' + draft.flow.slug, undefined, { auth: false })).status).toBe(404)
  expect((await owner.call(path + '/ledger', undefined, { auth: false })).status).toBe(401)
  expect(await (await owner.call(path + '/results')).json()).toMatchObject({ importedResponses: 2, starts: 0, liveCompletedResponses: 0 })
  const ledger = await (await owner.call(path + '/ledger')).json() as { responses: { completedAt: string; source: string; answers: { stepId: string; value: string }[] }[] }
  expect(ledger.responses).toHaveLength(2)
  for (const row of review.signupPreview!) {
    const saved = ledger.responses.find(r => r.completedAt === row.submittedAt)!
    expect(saved.source).toBe('imported')
    expect(Object.fromEntries(saved.answers.map(a => [a.stepId, a.value]))).toEqual(row.answers)
  }
  const later = await owner.commit({ ...signupInput, csv: signupCsv.replace('ava@', 'clara@').replace('bo@', 'drew@') })
  const laterPath = `/api/app/flows/${later.report.flowId}/ledger`
  const readLater = async () => (await (await owner.call(laterPath)).json() as typeof ledger).responses
  const saved = await readLater()
  expect(saved).toHaveLength(2)
  const undo = await owner.call(`/api/app/imports/${job.id}/undo`, {})
  expect(undo.status).toBe(200)
  await owner.finish(await undo.json(), 'undone')
  expect(await env.DB.prepare('SELECT count(*) n FROM responses WHERE flow_id=?').bind(review.flowId).first()).toEqual({ n: 0 })
  expect(await readLater()).toEqual(saved)
}, 90_000)
