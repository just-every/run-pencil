import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import { maintainPencil } from '../../src/core/app/maintenance'
import type { BuilderDraft, HandoffResponseState, Ledger } from '../../src/core/app/api'
import { contract } from '../../src/test/contract'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/mail-capture.mjs'
import { matureLoad } from './load-time-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]

let cookie = ''
let serial = 0
function request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  return SELF.fetch('http://localhost' + path, {
    method, redirect: 'manual',
    headers: {
      Host: 'localhost', Origin: 'http://localhost', 'Content-Type': 'application/json',
      'CF-Connecting-IP': `198.18.216.${++serial}`,
      ...(path.startsWith('/api/app/') ? { cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function ok<T>(path: string, body?: unknown, method?: string) {
  const response = await request(path, body, method)
  expect(response.ok, response.ok ? path : `${path}: ${await response.clone().text()}`).toBe(true)
  return response.json<T>()
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  await ok('/health')
  const owner = await env.DB.prepare('SELECT email FROM operators ORDER BY created_at,id LIMIT 1').first<{ email: string }>()
  expect(owner).not.toBeNull()
  await ok('/auth/magic-link', { email: owner!.email })
  const inbox = await developmentInbox(path => SELF.fetch('http://localhost' + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), owner!.email)
  const login = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
  expect(login.status).toBe(303)
  cookie = login.headers.get('set-cookie')!.split(';')[0]
})

type Session = { sessionId: string; sessionToken: string; revisionId: string; loadTime: string }
type Receipt = { responseId: string; completionStepId: string; idempotent: boolean; disposition: string }

contract(['WORK-003', 'GOV-006'], 'a private continuation locks the first section, shares only selected answers, and counts one completed response', async () => {
  const slug = 'two-person-' + crypto.randomUUID().slice(0, 8)
  const { id } = await ok<{ id: string }>('/api/app/flows', { title: 'Two-person request', slug })
  const app = `/api/app/flows/${id}`
  const publicFlow = `/api/public/flows/${slug}`
  const draft = () => ok<BuilderDraft>(app + '/draft')
  for (const prompt of ['Shared project', 'Private explanation', 'Manager decision', 'Manager notes']) {
    await ok(app + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step: { kind: 'question', questionType: 'short_text', prompt, required: true } })
  }
  await ok(app + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step: { kind: 'completion', questionType: null, prompt: 'Submitted together' } })
  const authored = await draft()
  const [shared, privateStep, second, last, done] = authored.steps
  await ok(app + '/draft/steps', { expectedVersion: authored.flow.draftVersion, step: { kind: 'completion', questionType: null, prompt: 'Escalated' } })
  const escalated = (await draft()).steps.at(-1)!
  const privateCalculation = { id: 'private-derived', name: 'Private derived value', type: 'text', expression: { kind: 'answer', stepId: privateStep.id } }
  const localCalculation = { id: 'manager-derived', name: 'Manager notes value', type: 'text', expression: { kind: 'answer', stepId: last.id } }
  const saveSettings = async (sharedStepIds: string[]) => {
    const { flow, formSettings } = await draft()
    return ok(app + '/draft/settings', {
      expectedVersion: flow.draftVersion, settings: { ...formSettings, calculations: [privateCalculation, localCalculation], handoff: { secondStepId: second.id, sharedStepIds } },
    }, 'PUT')
  }
  const publish = async () => request(app + '/publish', { expectedVersion: (await draft()).flow.draftVersion })
  await saveSettings([second.id])
  const invalidPublication = await publish()
  expect(invalidPublication.status).toBe(400)
  expect(await invalidPublication.text()).toContain('Only first-section questions can be shared')
  await saveSettings([shared.id])
  const branchOn = async (calculationId: string) => ok(app + '/draft/branches', {
    expectedVersion: (await draft()).flow.draftVersion,
    rules: [{
      sourceStepId: last.id, destinationStepId: escalated.id, predicateKind: 'equals', expectedValue: null, position: 0,
      condition: { kind: 'test', stepId: `variable:${calculationId}`, operator: 'equals', value: 'Escalate' },
    }],
  }, 'PUT')
  await branchOn(privateCalculation.id)
  const privateBranch = await publish()
  expect(privateBranch.status).toBe(400)
  expect(await privateBranch.text()).toContain('Second-section branch conditions must use second-section questions')
  await branchOn(localCalculation.id)
  expect((await publish()).status).toBe(201)

  const invite = await request(app + '/distribution', { contactIds: ['not-a-contact'], commandKey: crypto.randomUUID() })
  expect(invite.status).toBe(400)
  expect(await invite.text()).toContain('Invitations are unavailable')
  expect(await ok(app + '/distribution')).toMatchObject({ launches: [], participants: [] })

  const first = await ok<Session>(publicFlow + '/sessions', { deviceClass: 'desktop' })
  await matureLoad(first)
  const { sessionId, sessionToken, loadTime, revisionId } = first
  const ledger = () => ok<Ledger>(app + '/ledger?revisionId=' + revisionId)
  const identifier = 'private-handoff@example.test'
  const firstAnswers = [{ stepId: shared.id, value: 'Roof repair' }, { stepId: privateStep.id, value: identifier }]
  const handoff = { sessionId, sessionToken, loadTime, answers: firstAnswers }
  const secondAnswers = [{ stepId: second.id, value: 'Approved' }, { stepId: last.id, value: 'Start next week' }]
  const premature = await request(publicFlow + '/responses', { ...handoff, answers: [...firstAnswers, ...secondAnswers], idempotencyKey: crypto.randomUUID() })
  expect(premature.status).toBe(400)
  expect((await request(publicFlow + '/sessions/handoff', { ...handoff, answers: firstAnswers.slice(0, 1) })).status).toBe(400)
  expect((await ledger()).total).toBe(0)

  const issued = await request(publicFlow + '/sessions/handoff', handoff)
  expect(issued.ok).toBe(true)
  expect(issued.headers.get('cache-control')).toBe('no-store')
  expect(issued.headers.get('referrer-policy')).toBe('no-referrer')
  const { token } = await issued.json<{ token: string }>()
  expect(token).not.toBe(sessionToken)
  expect(await ok(publicFlow + '/sessions/handoff', handoff)).toEqual({ token })
  expect((await request(publicFlow + '/sessions/handoff', { ...handoff, answers: [{ stepId: shared.id, value: 'Replacement' }, firstAnswers[1]] })).status).toBe(400)
  expect((await request(publicFlow + '/responses', { ...handoff, idempotencyKey: crypto.randomUUID(), answers: [...firstAnswers, ...secondAnswers] })).status).toBe(400)
  expect((await ledger()).total).toBe(0)

  expect(await ok('/api/app/privacy/lookup', { identifier: identifier.toUpperCase() })).toMatchObject({
    counts: { responses: 0, partials: 1 }, forms: [{ id, title: 'Two-person request' }],
  })
  const exported = await ok<{ partials: unknown[] }>('/api/app/privacy/export', { identifier })
  expect(exported.partials).toEqual([expect.objectContaining({ sessionId, answers: firstAnswers, source: 'handoff' })])
  expect(JSON.stringify(exported)).not.toContain(token)

  await saveSettings([privateStep.id])
  expect((await publish()).status).toBe(201)
  expect(await ok('/api/public/flows/different-form/handoff', { token })).toEqual({ state: 'unavailable' })
  expect(await ok(publicFlow + '/handoff', { token: sessionToken })).toEqual({ state: 'unavailable' })
  const opened = await request(publicFlow + '/handoff', { token })
  expect(opened.headers.get('cache-control')).toBe('no-store')
  expect(opened.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  const raw = await opened.text()
  for (const privateValue of [privateStep.id, privateStep.prompt, firstAnswers[1].value, privateCalculation.id, privateCalculation.name, sessionToken]) expect(raw).not.toContain(privateValue)
  const continuation = JSON.parse(raw) as Extract<HandoffResponseState, { state: 'open' }>
  expect(continuation).toMatchObject({
    state: 'open', revisionId, sessionId, currentStepId: second.id, answers: [],
    sharedAnswers: [{ prompt: shared.prompt, value: firstAnswers[0].value }],
  })
  expect(continuation.flow.steps.map(step => step.id)).toEqual([second.id, last.id, done.id, escalated.id])
  expect(continuation.flow.formSettings?.calculations).toEqual([localCalculation])
  await matureLoad(continuation)
  const submission = { sessionId, sessionToken: continuation.sessionToken, loadTime: continuation.loadTime, idempotencyKey: crypto.randomUUID(), answers: secondAnswers }

  expect((await request(publicFlow + '/sessions/advance', { sessionId, sessionToken: continuation.sessionToken, stepId: shared.id })).status).toBe(400)
  expect((await request(publicFlow + '/responses', { ...submission, answers: [secondAnswers[0]] })).status).toBe(400)
  expect((await request(publicFlow + '/responses', { ...submission, answers: [...secondAnswers, { stepId: privateStep.id, value: 'Tampered' }] })).status).toBe(400)
  expect((await ledger()).total).toBe(0)

  const receipts = await Promise.all([
    ok<Receipt>(publicFlow + '/responses', submission),
    ok<Receipt>(publicFlow + '/responses', submission),
  ])
  expect(receipts.map(receipt => receipt.idempotent).sort()).toEqual([false, true])
  for (const receipt of receipts) expect(receipt).toMatchObject({ responseId: receipts[0].responseId, completionStepId: done.id, disposition: 'released' })
  expect(await ok(publicFlow + '/handoff', { token })).toEqual({ state: 'completed' })
  expect((await request(publicFlow + '/responses', { ...submission, idempotencyKey: crypto.randomUUID() })).status).toBe(400)
  const completed = await ledger()
  expect(completed.total).toBe(1)
  expect(completed.responses[0]).toMatchObject({ id: receipts[0].responseId, revisionId })
  expect(completed.responses[0].answers).toEqual(expect.arrayContaining(
    [...firstAnswers, ...secondAnswers].map(answer => expect.objectContaining(answer)),
  ))
  expect(completed.responses[0].answers).toHaveLength(4)
  expect(await ok('/api/app/privacy/lookup', { identifier })).toMatchObject({ counts: { responses: 1, partials: 0 } })

  const retained = await env.DB.prepare('SELECT answers_json,token_hash FROM respondent_handoffs WHERE session_id=?').bind(sessionId).first()
  expect(retained).toMatchObject({ answers_json: null, token_hash: expect.any(String) })
  expect(retained?.token_hash).not.toBe(token)
  await env.DB.prepare("UPDATE respondent_handoffs SET expires_at='2000-01-01T00:00:00.000Z' WHERE session_id=?").bind(sessionId).run()
  expect(await ok(publicFlow + '/handoff', { token })).toEqual({ state: 'unavailable' })
  expect((await request(publicFlow + '/responses', submission)).status).toBe(400)
  expect((await ledger()).total).toBe(1)

  await request(`/api/app/responses/${receipts[0].responseId}`, {}, 'DELETE').then(response => expect(response.status).toBe(204))
  expect(await env.DB.prepare('SELECT session_id FROM respondent_handoffs WHERE session_id=?').bind(sessionId).first()).toBeNull()
  expect((await ledger()).total).toBe(0)

  const unfinished = await ok<Session>(publicFlow + '/sessions', { deviceClass: 'desktop' })
  const pending = await ok<{ token: string }>(publicFlow + '/sessions/handoff', { sessionId: unfinished.sessionId, sessionToken: unfinished.sessionToken, loadTime: unfinished.loadTime, answers: firstAnswers })
  expect(await ok('/api/app/privacy/erase', { identifier, confirm: true })).toMatchObject({ completed: true, counts: { partials: 1 } })
  expect(await ok(publicFlow + '/handoff', pending)).toEqual({ state: 'unavailable' })
  expect(await env.DB.prepare('SELECT session_id FROM respondent_handoffs WHERE session_id=?').bind(unfinished.sessionId).first()).toBeNull()

  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const fast = await ok<Session>(publicFlow + '/sessions', { deviceClass: 'desktop' })
    const suspectLink = await ok<{ token: string }>(publicFlow + '/sessions/handoff', {
      sessionId: fast.sessionId, sessionToken: fast.sessionToken, loadTime: fast.loadTime, answers: firstAnswers,
    })
    expect(await env.DB.prepare('SELECT quarantine_reason FROM respondent_handoffs WHERE session_id=?').bind(fast.sessionId).first())
      .toEqual({ quarantine_reason: 'minimum-fill-time' })
    const suspect = await ok<Extract<HandoffResponseState, { state: 'open' }>>(publicFlow + '/handoff', suspectLink)
    const quarantined = await ok<Receipt>(publicFlow + '/responses', {
      sessionId: suspect.sessionId, sessionToken: suspect.sessionToken, loadTime: suspect.loadTime,
      idempotencyKey: crypto.randomUUID(), answers: secondAnswers, honeypot: 'filled',
    })
    expect(quarantined.disposition).toBe('quarantined')
    expect(await env.DB.prepare('SELECT quarantine_reason FROM responses WHERE id=?').bind(quarantined.responseId).first())
      .toEqual({ quarantine_reason: 'honeypot' })
    expect((await ok<Ledger>(app + '/ledger?revisionId=' + fast.revisionId)).total).toBe(0)
  } finally { vi.useRealTimers() }
}, 90_000)

contract(['WORK-003', 'GOV-003'], 'closing a handoff revokes access while legal hold preserves its answers until notice elapses', async () => {
  const slug = 'held-handoff-' + crypto.randomUUID().slice(0, 8)
  const { id } = await ok<{ id: string }>('/api/app/flows', { title: 'Handoff under legal hold', slug })
  const app = `/api/app/flows/${id}`
  const publicFlow = `/api/public/flows/${slug}`
  const draft = () => ok<BuilderDraft>(app + '/draft')
  for (const prompt of ['Private first answer', 'Second answer']) {
    await ok(app + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step: { kind: 'question', questionType: 'short_text', prompt, required: true } })
  }
  await ok(app + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step: { kind: 'completion', questionType: null, prompt: 'Done' } })
  const authored = await draft()
  const [first, second] = authored.steps
  await ok(app + '/draft/settings', {
    expectedVersion: authored.flow.draftVersion,
    settings: { ...authored.formSettings, handoff: { secondStepId: second.id, sharedStepIds: [] } },
  }, 'PUT')
  await ok(app + '/publish', { expectedVersion: (await draft()).flow.draftVersion })
  const { sessionId, sessionToken, loadTime } = await ok<Session>(publicFlow + '/sessions', { deviceClass: 'desktop' })
  const answers = [{ stepId: first.id, value: 'Held private answer' }]
  const { token } = await ok<{ token: string }>(publicFlow + '/sessions/handoff', { sessionId, sessionToken, loadTime, answers })
  const stored = () => env.DB.prepare('SELECT answers_json,token_hash,created_at FROM respondent_handoffs WHERE session_id=?').bind(sessionId).first()
  expect(await stored()).toMatchObject({ answers_json: JSON.stringify(answers), created_at: expect.any(String) })

  await ok(app + '/retention', { days: 30, legalHold: true, version: 0, confirmAutomaticDeletion: false }, 'PUT')
  expect((await request(app + '/close', {})).ok).toBe(true)
  expect(await ok(publicFlow + '/handoff', { token })).toEqual({ state: 'unavailable' })
  expect((await request(publicFlow + '/sessions/advance', { sessionId, sessionToken: token, stepId: second.id })).status).toBe(400)
  expect(await stored()).toMatchObject({ answers_json: JSON.stringify(answers), token_hash: null })

  const day = 86_400_000
  const releaseAt = Date.now() + 60 * day
  await env.DB.prepare('UPDATE oa_sessions SET expires_at=?').bind(releaseAt + 8 * day).run()
  await maintainPencil(env, releaseAt)
  expect(await stored()).toMatchObject({ answers_json: JSON.stringify(answers) })

  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(releaseAt)
    const released = await ok<{ notices: { saves: number; earliestDeletion: string } }>(
      app + '/retention', { days: 30, legalHold: false, version: 1, confirmAutomaticDeletion: true }, 'PUT',
    )
    expect(released.notices).toMatchObject({ saves: 1, earliestDeletion: new Date(releaseAt + 7 * day).toISOString() })
    await maintainPencil(env, releaseAt + 7 * day - 1)
    expect(await stored()).toMatchObject({ answers_json: JSON.stringify(answers) })
    await maintainPencil(env, releaseAt + 7 * day)
    expect(await stored()).toBeNull()
    expect(await env.DB.prepare('SELECT id FROM respondent_sessions WHERE id=?').bind(sessionId).first()).toBeNull()
    expect(await env.DB.prepare("SELECT item_id FROM retention_notices WHERE kind='save' AND item_id=?").bind(sessionId).first()).toBeNull()
  } finally { vi.useRealTimers() }
}, 90_000)

contract('WORK-003', 'a first section larger than a D1 row keeps every Unicode answer through handoff and completion', async () => {
  const slug = 'large-handoff-' + crypto.randomUUID().slice(0, 8)
  const { id } = await ok<{ id: string }>('/api/app/flows', { title: 'Large two-person form', slug })
  const app = `/api/app/flows/${id}`
  const publicFlow = `/api/public/flows/${slug}`
  const draft = await ok<BuilderDraft>(app + '/draft')
  const revision = await env.DB.prepare("SELECT id FROM flow_revisions WHERE flow_id=? AND state='draft'").bind(id).first<string>('id')
  const questions = Array.from({ length: 150 }, (_, index) => ({
    id: `first-${index}`, kind: 'question', type: 'long_text', prompt: `First-section question ${index + 1}`,
  }))
  const email = { id: 'email', kind: 'question', type: 'email', prompt: 'Contact email' }
  const second = { id: 'second', kind: 'question', type: 'short_text', prompt: 'Second section' }
  const done = { id: 'done', kind: 'completion', type: null, prompt: 'Completed' }
  const now = new Date().toISOString()
  await env.DB.prepare(`INSERT INTO flow_steps (id,revision_id,stable_id,position,kind,question_type,prompt,required,next_step_stable_id,created_at,updated_at)
    SELECT ? || '-' || json_extract(value,'$.id'),?,json_extract(value,'$.id'),CAST(key AS INTEGER),
      json_extract(value,'$.kind'),json_extract(value,'$.type'),json_extract(value,'$.prompt'),json_extract(value,'$.type') IS NOT NULL,
      lead(json_extract(value,'$.id')) OVER (ORDER BY CAST(key AS INTEGER)),?,?
    FROM json_each(?)`).bind(revision, revision, now, now, JSON.stringify([...questions, email, second, done])).run()
  await ok(app + '/draft/settings', {
    expectedVersion: draft.flow.draftVersion,
    settings: { ...draft.formSettings, handoff: { secondStepId: second.id, sharedStepIds: [questions[0].id] } },
  }, 'PUT')
  const configured = await ok<BuilderDraft>(app + '/draft')
  await ok(app + '/publish', { expectedVersion: configured.flow.draftVersion })

  const session = await ok<Session>(publicFlow + '/sessions', { deviceClass: 'desktop' })
  const value = '字'.repeat(4994) + '😀'
  const identifier = 'chunked-handoff@example.test'
  const answers = [...questions.map((question, index) => ({ stepId: question.id, value: value + index })), { stepId: email.id, value: identifier }]
  expect(new TextEncoder().encode(JSON.stringify(answers)).byteLength).toBeGreaterThan(2 * 1024 * 1024)
  await matureLoad(session)
  const { sessionId, sessionToken, loadTime } = session
  const handoff = { sessionId, sessionToken, loadTime, answers }
  const [issued, duplicate] = await Promise.all([
    ok<{ token: string }>(publicFlow + '/sessions/handoff', handoff),
    ok<{ token: string }>(publicFlow + '/sessions/handoff', handoff),
  ])
  expect(duplicate).toEqual(issued)
  const chunks = await env.DB.prepare('SELECT content FROM respondent_handoff_answer_chunks WHERE session_id=? ORDER BY position')
    .bind(sessionId).all<{ content: string }>()
  expect(chunks.results.length).toBeGreaterThan(1)
  expect(JSON.parse(chunks.results.map(chunk => chunk.content).join(''))).toEqual(answers)
  expect(await ok('/api/app/privacy/lookup', { identifier })).toMatchObject({ counts: { partials: 1 } })
  expect((await ok<{ partials: unknown[] }>('/api/app/privacy/export', { identifier })).partials)
    .toEqual([expect.objectContaining({ sessionId, answers, source: 'handoff' })])
  const continuation = await ok<Extract<HandoffResponseState, { state: 'open' }>>(publicFlow + '/handoff', issued)
  expect(continuation.sharedAnswers).toEqual([{ prompt: questions[0].prompt, value: answers[0].value }])
  await matureLoad(continuation)
  const finalAnswer = { stepId: second.id, value: 'Approved' }
  const receipt = await ok<Receipt>(publicFlow + '/responses', {
    sessionId, sessionToken: continuation.sessionToken, loadTime: continuation.loadTime,
    idempotencyKey: crypto.randomUUID(), answers: [finalAnswer],
  })
  expect(receipt).toMatchObject({ disposition: 'released', completionStepId: done.id })
  const finalized = await env.DB.prepare('SELECT step_id,value_json FROM response_answers WHERE response_id=?')
    .bind(receipt.responseId).all<{ step_id: string; value_json: string }>()
  expect(Object.fromEntries(finalized.results.map(answer => [answer.step_id, JSON.parse(answer.value_json)])))
    .toEqual(Object.fromEntries([...answers, finalAnswer].map(answer => [answer.stepId, answer.value])))
  expect(await env.DB.prepare('SELECT count(*) n FROM respondent_handoff_answer_chunks WHERE session_id=?').bind(sessionId).first()).toEqual({ n: 0 })

  const unfinished = await ok<Session>(publicFlow + '/sessions', { deviceClass: 'desktop' })
  const pending = await ok<{ token: string }>(publicFlow + '/sessions/handoff', { sessionId: unfinished.sessionId, sessionToken: unfinished.sessionToken, loadTime: unfinished.loadTime, answers })
  expect(await ok('/api/app/privacy/erase', { identifier, confirm: true }))
    .toMatchObject({ completed: true, counts: { responses: 1, partials: 1 } })
  expect(await ok(publicFlow + '/handoff', pending)).toEqual({ state: 'unavailable' })
  expect(await env.DB.prepare('SELECT count(*) n FROM respondent_handoff_answer_chunks WHERE session_id=?')
    .bind(unfinished.sessionId).first()).toEqual({ n: 0 })
}, 90_000)
