import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import { allStoredData } from './import-privacy-fixture'
import { counts, googleHttp, type ImportJob } from './google-import-http'
import { ambiguousGoogleCsv, answerCanary, branchDefinition, googleInput, ordinaryEmail, quoteCsv, simpleGoogleJson, skippedIdentity } from '../fixtures/form-import/google-fixture'
import type { ImportInput } from '../../src/core/features/importing/model'
declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))
contract(['IMPORT-001', 'IMPORT-002', 'IMPORT-003', 'IMPORT-004'], 'Google public commit pins anonymous history, omits every identity copy, replays both files and undoes without mail', async () => {
  const f = await googleHttp(), before = await counts(), initial = await f.review(googleInput)
  const first = initial.questions.find(question => question.sourceId === 'first')!, second = initial.questions.find(question => question.sourceId === 'second')!
  const input = { ...googleInput, columns: initial.columns.map(column => column.column === 3 ? { ...column, target: first.id } : column.column === 4 ? { ...column, target: second.id } : column) }
  const { report, job } = await f.commit(input)
  const rows = (await env.DB.prepare('SELECT r.*,v.state AS revision_state FROM responses r JOIN flow_revisions v ON v.id=r.revision_id WHERE r.flow_id=? ORDER BY r.completed_at').bind(report.flowId).all()).results
  expect(rows).toHaveLength(2)
  expect(rows.map(row => row.completed_at)).toEqual(['2026-04-22T23:10:11.000Z', '2026-04-24T01:12:13.000Z'])
  expect(rows.every(row => row.source === 'imported' && row.state === 'released' && row.participant_id === null && row.revision_state === 'published')).toBe(true)
  expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM responses r JOIN respondent_sessions s ON s.id=r.session_id WHERE r.flow_id=?').bind(report.flowId).first())).toEqual({ n: 0 })
  const answers = (await env.DB.prepare('SELECT a.step_id,a.value_json FROM response_answers a JOIN responses r ON r.id=a.response_id WHERE r.flow_id=? ORDER BY r.completed_at,a.step_id').bind(report.flowId).all()).results
  expect(answers).toContainEqual({ step_id: first.id, value_json: JSON.stringify('left') }); expect(answers).toContainEqual({ step_id: second.id, value_json: JSON.stringify('right') })
  expect(JSON.stringify(answers)).toContain(answerCanary)
  const stored = await allStoredData(); expect(stored).not.toContain(skippedIdentity); expect(stored).not.toContain('PRIVATE-GRADE-73f2a'); expect(stored).not.toContain('SYNTHETIC-PRIVATE-73f2a')
  const after = await counts()
  for (const table of ['distribution_contacts', 'invitation_participants', 'invitation_launches', 'respondent_sessions', 'response_outbox', 'mail_deliveries', 'local_mail_outbox', 'rer_mail_development_outbox', 'revision_metric_counters', 'notification_deliveries', 'notification_attempts']) expect(after[table], table).toBe(before[table])
  const results = await f.call(`/api/app/flows/${report.flowId}/results`); expect(results.status).toBe(200)
  expect(await results.json()).toMatchObject({ importedResponses: 2, liveCompletedResponses: 0, starts: 0, completionRate: 0, averageCompletionMilliseconds: 0 })
  const again = await f.commit(input); expect(again.job.id).toBe(job.id); expect(again.report.alreadyImported).toBe(true)
  expect(await counts()).toEqual(after)
  const reinterpretedInput = { ...input, google: { timeZone: 'UTC' } }, reinterpreted = await f.review(reinterpretedInput)
  expect(reinterpreted.alreadyImported).toBe(true)
  const replay = await f.call('/api/app/imports/commit', { ...reinterpretedInput, plannedAt: reinterpreted.plannedAt, fingerprint: reinterpreted.fingerprint, acknowledged: true })
  expect(replay.status).toBe(200); expect((await replay.json() as ImportJob).id).toBe(job.id)
  expect((await env.DB.prepare('SELECT completed_at FROM responses WHERE flow_id=? ORDER BY completed_at').bind(report.flowId).all()).results).toEqual(rows.map(row => ({ completed_at: row.completed_at })))
  expect(await counts()).toEqual(after)
  const other = await googleHttp(f.workspace)
  const recognized = await other.review(input); expect(recognized.heldByOtherOperator).toBe(true)
  const otherBefore = await counts()
  for (const action of ['resume', 'undo']) {
    const denied = await other.call(`/api/app/imports/${job.id}/${action}`, {}); expect(denied.status).toBe(400)
    expect(await denied.text()).not.toContain(answerCanary)
  }
  expect(await counts()).toEqual(otherBefore)
  const undo = await f.call(`/api/app/imports/${job.id}/undo`, {}); expect(undo.status).toBe(200); await f.finish(await undo.json(), 'undone')
  expect((await (await f.call(`/api/app/imports/${job.id}/undo`, {})).json() as ImportJob).state).toBe('undone')
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM responses WHERE flow_id=?').bind(report.flowId).first()).toEqual({ n: 0 })
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM flows WHERE id=?').bind(report.flowId).first()).toEqual({ n: 0 })
}, 90_000)
contract(['IMPORT-002', 'IMPORT-004'], 'CSV-only public route preserves whole labels, prepares privately and resumes custody; revoked sessions cannot continue', async () => {
  const f = await googleHttp(), input: ImportInput = { source: 'google-forms', definition: '', csv: quoteCsv([['Timestamp', 'Answer', 'Email Address'], ...Array.from({ length: 23 }, (_, i) => ['23/04/2026 ' + String(i).padStart(2, '0') + ':10:11', i === 0 ? answerCanary : `Historical answer ${i}`, skippedIdentity])]), google: { title: 'Flat historical form', timeZone: 'Australia/Brisbane', questions: [{ sourceId: 'csv:1', type: 'short_text' }] } }
  const checkbox: ImportInput = { ...input, csv: quoteCsv([['Timestamp', 'Colors', 'Workspace preference', 'Email address remarks'], ['23/04/2026 09:10:11', 'Red', 'Shared office', 'Work email preferred'], ['24/04/2026 09:10:11', 'Blue', 'Private office', 'Personal email preferred'], ['25/04/2026 09:10:11', 'Red, Blue', 'Remote', 'Either address']]), google: { ...input.google, questions: [{ sourceId: 'csv:1', type: 'multiple_choice', choices: ['Red', 'Blue'] }] } }
  const before = await counts(), refused = await f.review(checkbox)
  expect(refused.rowErrors).toEqual([expect.objectContaining({ row: 4, column: 'Colors' })])
  expect(refused.responseCount).toBe(2)
  expect((await f.call('/api/app/imports/commit', { ...checkbox, columns: refused.columns, plannedAt: refused.plannedAt, fingerprint: refused.fingerprint, acknowledged: true })).status).toBe(400)
  expect(await counts()).toEqual(before)
  for (const definition of ['', JSON.stringify({ info: { title: 'Colors' }, items: [{ itemId: 'colors-item', title: 'Colors', questionItem: { question: { questionId: 'colors', choiceQuestion: { type: 'CHECKBOX', options: [{ value: 'Red' }, { value: '1' }] } } } }] })]) {
    const selected: ImportInput = { ...checkbox, definition, csv: quoteCsv([['Timestamp', 'Colors'], ['23/04/2026 09:10:11', 'Red'], ['24/04/2026 09:10:11', '1']]), google: { ...checkbox.google, questions: definition ? [] : [{ sourceId: 'csv:1', type: 'multiple_choice', choices: ['Red', '1'] }] } }
    const reviewed = await f.review(selected), question = reviewed.questions.find(question => question.prompt === 'Colors')!
    expect(reviewed.rowErrors).toEqual([])
    expect(reviewed.responseCount).toBe(2)
    const choice = question.choices.find(option => option.label === 'Red')!.id
    const forged = { ...selected, plannedAt: reviewed.plannedAt, columns: reviewed.columns.map(column => column.column === 1 ? { ...column, choice } : column) }
    expect((await f.call('/api/app/imports/review', forged)).status).toBe(400)
    expect(await counts()).toEqual(before)
    expect((await f.call('/api/app/imports/commit', { ...forged, fingerprint: reviewed.fingerprint, acknowledged: true })).status).toBe(400)
    expect(await counts()).toEqual(before)
  }
  const whole = await f.commit({ ...checkbox, google: { ...checkbox.google, questions: [{ sourceId: 'csv:1', type: 'multiple_choice', choices: ['Red', 'Blue', 'Red, Blue'] }] } })
  const question = whole.report.questions.find(question => question.sourceId === 'csv:1')!
  const preserved = (await env.DB.prepare('SELECT a.value_json FROM response_answers a JOIN responses r ON r.id=a.response_id WHERE r.flow_id=? AND a.step_id=? ORDER BY r.completed_at').bind(whole.report.flowId, question.id).all<{ value_json: string }>()).results
  expect(preserved.map(answer => JSON.parse(answer.value_json))).toEqual(question.choices.map(choice => [choice.id]))
  for (const [title, expected] of [['Workspace preference', ['Shared office', 'Private office', 'Remote']], ['Email address remarks', ['Work email preferred', 'Personal email preferred', 'Either address']]] as const) {
    const ordinary = whole.report.questions.find(question => question.prompt === title)!
    expect(ordinary.questionType).toBe('short_text')
    const answers = (await env.DB.prepare('SELECT a.value_json FROM response_answers a JOIN responses r ON r.id=a.response_id WHERE r.flow_id=? AND a.step_id=? ORDER BY r.completed_at').bind(whole.report.flowId, ordinary.id).all<{ value_json: string }>()).results
    expect(answers.map(answer => JSON.parse(answer.value_json))).toEqual(expected)
  }
  const review = await f.review(input)
  const prepared = await f.call('/api/app/imports/commit', { ...input, columns: review.columns, plannedAt: review.plannedAt, fingerprint: review.fingerprint, acknowledged: true })
  expect(prepared.status).toBe(200); const job = await prepared.json() as ImportJob; expect(job.state).toBe('preparing')
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM flows WHERE id=?').bind(review.flowId).first()).toEqual({ n: 0 })
  await env.DB.prepare('UPDATE oa_sessions SET revoked_at=? WHERE id=?').bind(Date.now(), f.sessionId).run()
  for (const action of ['resume', 'undo']) expect((await f.call(`/api/app/imports/${job.id}/${action}`, {})).status).toBe(401)
  await env.DB.prepare('UPDATE oa_sessions SET revoked_at=NULL WHERE id=?').bind(f.sessionId).run()
  const resumed = await f.call(`/api/app/imports/${job.id}/resume`, {}); expect(resumed.status).toBe(200)
  const partial = await resumed.json() as ImportJob; expect(partial.state).toBe('applying'); expect(partial.checkpoint).toBeGreaterThan(0)
  const interim = await env.DB.prepare('SELECT COUNT(*) AS n FROM responses WHERE flow_id=?').bind(review.flowId).first<{ n: number }>()
  expect(interim!.n).toBeGreaterThan(0); expect(interim!.n).toBeLessThan(23)
  await f.finish(partial)
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM responses WHERE flow_id=?').bind(review.flowId).first()).toEqual({ n: 23 })
  expect((await f.commit(input)).job.id).toBe(job.id)
  expect(await allStoredData()).not.toContain(skippedIdentity)
}, 90_000)

contract(['IMPORT-002', 'IMPORT-003', 'IMPORT-004'], 'explicit Google historical columns stay in the closed revision without creating people or effects', async () => {
  const f = await googleHttp()
  const definition = JSON.stringify({ info: { title: 'Return feedback' }, items: [
    { itemId: 'current-item', title: 'Feedback on delivery', questionItem: { question: { questionId: 'current-question', textQuestion: { paragraph: true } } } },
    { itemId: 'file-item', title: 'Proof of delivery', questionItem: { question: { questionId: 'file-question', fileUploadQuestion: { folderId: 'sample' } } } },
  ] })
  const input: ImportInput = {
    source: 'google-forms', definition,
    csv: quoteCsv([['Timestamp', 'Feedback on delivery', 'Email Address', 'Old collection point', 'Proof of delivery'],
      ['10/29/2025 12:31:10', 'Já chegou', 'mara@example.com', 'Balcão', 'https://drive.google.com/open?id=ExampleFile']]),
    google: { timeZone: 'America/New_York', dateOrder: 'MDY', questions: [
      { sourceId: 'csv:2', type: 'email', historicalOnly: true }, { sourceId: 'csv:3', type: 'long_text', historicalOnly: true },
    ] },
  }
  const before = await counts()
  const review = await f.review(input)
  expect(review.google?.inventory).toEqual({ rows: 1, columns: [
    { column: 0, nonblank: 1 }, { column: 1, nonblank: 1 }, { column: 2, nonblank: 1 }, { column: 3, nonblank: 1 },
    { column: 4, nonblank: 1, omittedReason: expect.stringContaining('File-upload') },
  ] })
  const { job } = await f.commit(input, review)
  const questions = (await env.DB.prepare(`SELECT v.state, s.prompt FROM flow_steps s JOIN flow_revisions v ON v.id=s.revision_id
    WHERE v.flow_id=? AND s.kind='question' ORDER BY v.number,s.position`).bind(review.flowId).all()).results
  expect(questions).toEqual([
    { state: 'published', prompt: 'Feedback on delivery' }, { state: 'published', prompt: 'Email Address' },
    { state: 'published', prompt: 'Old collection point' }, { state: 'draft', prompt: 'Feedback on delivery' },
  ])
  const answers = (await env.DB.prepare(`SELECT a.value_json AS value FROM response_answers a JOIN responses r ON r.id=a.response_id
    WHERE r.flow_id=? AND r.participant_id IS NULL AND r.notification_eligible=0`).bind(review.flowId).all<{ value: string }>()).results
  expect(answers.map(row => JSON.parse(row.value)).sort()).toEqual(['Balcão', 'Já chegou', 'mara@example.com'])
  expect(await allStoredData()).not.toContain('ExampleFile')
  const after = await counts()
  for (const table of ['operators', 'distribution_contacts', 'invitation_participants', 'respondent_sessions', 'response_outbox', 'notification_deliveries', 'mail_deliveries', 'local_mail_outbox', 'rer_mail_development_outbox']) {
    expect(after[table], table).toBe(before[table])
  }
  expect((await f.commit(input)).job.id).toBe(job.id)
  expect(await counts()).toEqual(after)

  const tenant = await googleHttp()
  for (const resource of ['draft', 'ledger', 'questions']) {
    const denied = await tenant.call(`/api/app/flows/${review.flowId}/${resource}`)
    expect(denied.status).toBe(404)
    expect(await denied.text()).not.toContain('mara@example.com')
  }
  expect((await tenant.call(`/api/app/imports/${job.id}`)).status).toBe(400)
  expect(await (await tenant.call('/api/app/imports')).json()).toEqual([])
  const independent = await tenant.review(input)
  expect(independent.alreadyImported).toBe(false)
  expect(independent.heldByOtherOperator).toBe(false)
  expect(independent.flowId).not.toBe(review.flowId)
}, 90_000)

contract(['IMPORT-002', 'IMPORT-003'], 'a matching question title cannot turn Google quiz metadata into a historical answer', async () => {
  const f = await googleHttp()
  const titles = ['Score', 'Entry [Feedback]', 'Answer key [Entry]', 'Feedback on delivery']
  const input: ImportInput = {
    source: 'google-forms',
    definition: JSON.stringify({
      info: { title: 'Workshop quiz' }, settings: { quizSettings: { isQuiz: true } },
      items: titles.map((title, i) => ({
        itemId: `item${i}`, title, questionItem: { question: { questionId: `q${i}`, textQuestion: {} } },
      })),
    }),
    csv: quoteCsv([['Timestamp', ...titles], ['10/29/2025 12:31:10', 'private-grade', 'private-feedback', 'private-key', 'Arrived safely']]),
    google: { timeZone: 'UTC', dateOrder: 'MDY' },
  }
  const initial = await f.review(input)
  const columns = initial.columns.map(c => c.column === 0 ? c : { ...c, target: initial.questions[c.column - 1].id })
  const reviewed = await f.review({ ...input, columns })
  expect(reviewed.forbiddenColumns).toEqual([1, 2, 3])
  expect(reviewed.columns.slice(1).map(c => c.target)).toEqual(['skip', 'skip', 'skip', initial.questions[3].id])
  expect(reviewed.google?.inventory.columns.slice(1, 4)).toEqual([1, 2, 3].map(column => ({
    column, nonblank: 1, omittedReason: expect.any(String),
  })))
  await f.commit({ ...input, columns }, reviewed)
  const stored = await allStoredData()
  expect(stored).toContain('Arrived safely')
  for (const marker of ['private-grade', 'private-feedback', 'private-key']) expect(stored).not.toContain(marker)
}, 90_000)

contract(['IMPORT-002', 'IMPORT-003'], 'direct Google download offsets distinguish the two submissions during a repeated local hour', async () => {
  const f = await googleHttp()
  const input: ImportInput = {
    source: 'google-forms', definition: simpleGoogleJson, google: { timeZone: 'America/New_York' },
    csv: quoteCsv([
      ['Timestamp', 'Answer'],
      ['2025/11/02 1:30:15 AM GMT-4', 'Before the change'],
      ['2025/11/02 1:30:15 AM GMT-5', 'After the change'],
    ]),
  }
  const review = await f.review(input)
  expect(review.rowErrors).toEqual([])
  await f.commit(input, review)
  const times = (await env.DB.prepare('SELECT completed_at FROM responses WHERE flow_id=? ORDER BY completed_at')
    .bind(review.flowId).all<{ completed_at: string }>()).results
  expect(times.map(row => row.completed_at)).toEqual(['2025-11-02T05:30:15.000Z', '2025-11-02T06:30:15.000Z'])

  for (const time of ['2025/11/02 1:30:15 AM', '2025/11/02 1:30:15 AM GMT+5:99', '2025/11/02 1:30:15 AM GMT+4']) {
    const wrong = { ...input, csv: quoteCsv([['Timestamp', 'Answer'], [time, 'Needs review']]) }
    const blocked = await f.review(wrong)
    expect(blocked.responseCount).toBe(0)
    expect(blocked.rowErrors).toContainEqual(expect.objectContaining({ row: 2, column: 'Timestamp' }))
    expect((await f.call('/api/app/imports/commit', { ...wrong, plannedAt: blocked.plannedAt, fingerprint: blocked.fingerprint, acknowledged: true })).status).toBe(400)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM flows WHERE id=?').bind(blocked.flowId).first()).toEqual({ n: 0 })
  }
}, 90_000)
