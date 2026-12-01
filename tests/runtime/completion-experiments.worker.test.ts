import { applyD1Migrations, createScheduledController, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import worker from '../../src/core/app/worker'
import type { BuilderDraft, PublicFlow } from '../../src/core/app/api'
import type { CompletionExperiment, CompletionProposal } from '../../src/core/shared/completionExperiments'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/development-outbox'
import { matureLoad } from './load-time-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
type Session = { sessionId: string; sessionToken: string; revisionId: string; loadTime: string; flow: PublicFlow }
type Report = { proposals: CompletionProposal[]; experiments: CompletionExperiment[] }

const origin = 'http://localhost'
let cookie = ''
let serial = 0
function request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', sessionCookie = cookie) {
  return SELF.fetch(origin + path, {
    method, redirect: 'manual',
    headers: { Host: 'localhost', Origin: origin, cookie: sessionCookie, 'Content-Type': 'application/json', 'CF-Connecting-IP': `198.18.178.${++serial}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function call<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const response = await request(path, body, method)
  const text = await response.text()
  expect(response.ok, `${path}: ${text}`).toBe(true)
  return text ? JSON.parse(text) as T : undefined as T
}

async function tick() {
  await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: '15 * * * *' }), env)
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  await call('/health')
  const email = 'owner@aurora-coffee.test'
  await call('/auth/magic-link', { email })
  const inbox = await developmentInbox(path => SELF.fetch(origin + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), email)
  const login = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
  expect(login.status).toBe(303)
  cookie = login.headers.get('set-cookie')!.split(';')[0]
})

contract(['AGENT-008', 'FLOW-017'], 'suggests a specific drop-off edit, enrolls balanced revision-pinned sessions, and freezes rates before a human picks the winner', async () => {
  const slug = 'checkout-feedback-experiment'
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Checkout feedback experiment', slug })
  const root = `/api/app/flows/${flow.id}`
  const experiments = root + '/completion-experiments'
  const respondent = `/api/public/flows/${slug}`
  const draft = () => call<BuilderDraft>(root + '/draft')
  const publish = async () => (await call<{ revision: { id: string } }>(root + '/publish', { expectedVersion: (await draft()).flow.draftVersion })).revision.id
  const update = async (stepId: string, prompt: string, required: boolean) => call(root + '/draft',
    { stepId, prompt, required, expectedVersion: (await draft()).flow.draftVersion }, 'PUT')
  for (const step of [
    { kind: 'question', questionType: 'yes_no', prompt: 'Did you find what you needed?', required: true },
    { kind: 'question', questionType: 'long_text', prompt: 'Tell us every reason you chose this checkout option', required: true },
    { kind: 'completion', questionType: null, prompt: 'Thanks for the feedback' },
  ]) await call(root + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })

  const [first, dropOff, done] = (await draft()).steps
  const baseline = await publish()
  const start = (experimentId?: string) => call<Session>(respondent + '/sessions', { deviceClass: 'desktop', source: 'direct', experimentId })
  const expire = (session: Session) => env.DB.prepare("UPDATE respondent_sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").bind(session.sessionId).run()
  const report = () => call<Report>(experiments)
  expect((await report()).proposals).toEqual([])
  for (let index = 0; index < 6; index += 1) {
    const session = await start()
    await call(respondent + '/sessions/advance', { sessionId: session.sessionId, sessionToken: session.sessionToken, stepId: dropOff.id })
    await expire(session)
  }
  await tick()
  expect((await report()).proposals).toEqual([{
    questionId: dropOff.id, prompt: dropOff.prompt, reached: 6, dropped: 6, timing: null, straightLiningFlags: 0, baselineRevisionId: baseline, baselineNumber: 1, variants: [],
  }])

  await update(dropOff.id, dropOff.prompt, false)
  const variant = await publish()
  await update(first.id, 'How about this updated question?', true)
  const unrelatedRevision = await publish()
  expect((await report()).proposals[0].variants).toEqual([{ id: variant, number: 2 }])

  const approval = { baselineRevisionId: baseline, variantRevisionId: variant, questionId: dropOff.id, startsPerVariant: 3, windowMinutes: 1 }
  expect((await request(experiments, approval, 'POST', '')).status).toBe(401)
  expect((await request(experiments, { ...approval, variantRevisionId: unrelatedRevision })).status).toBe(400)
  expect((await request(experiments, { ...approval, startsPerVariant: 1 })).status).toBe(400)
  const { id } = await call<{ id: string }>(experiments, approval)
  const winnerPath = `${experiments}/${id}/winner`
  const read = async () => (await report()).experiments[0]
  expect(await read()).toMatchObject({ state: 'enrolling', path: `/f/${slug}?completion-experiment=${id}`, stopsAt: null })
  expect((await request(winnerPath, { revisionId: variant })).status).toBe(409)
  expect((await request('/api/public/flows/aurora-visit/sessions', { deviceClass: 'desktop', experimentId: id })).status).toBe(404)
  expect((await request(respondent + '/sessions', { deviceClass: 'desktop', experimentId: id, source: 'embed' })).status).toBe(400)
  expect((await start()).revisionId).toBe(unrelatedRevision)

  const sessions: Session[] = []
  for (let pair = 0; pair < 3; pair += 1) {
    const [left, right] = await Promise.all([start(id), start(id)])
    expect(new Set([left.revisionId, right.revisionId])).toEqual(new Set([baseline, variant]))
    sessions.push(left, right)
  }
  for (const session of sessions) {
    expect(session.flow.revision.id).toBe(session.revisionId)
    expect(session.flow.steps.map(step => step.prompt)).toContain(first.prompt)
    expect(session.flow.steps.find(step => step.id === dropOff.id)?.required).toBe(session.revisionId === baseline)
    await matureLoad(session)
  }
  const overCapacity = await request(respondent + '/sessions', { deviceClass: 'desktop', experimentId: id })
  expect(overCapacity.status).toBe(409)
  expect(await overCapacity.json()).toMatchObject({ error: 'FLOW_CLOSED', closedFlow: { message: 'This experiment has reached its enrollment target.' } })
  expect(await read()).toMatchObject({ state: 'observing', baseline: { starts: 3, result: null }, variant: { starts: 3, result: null } })

  const a = sessions.filter(session => session.revisionId === baseline)
  const b = sessions.filter(session => session.revisionId === variant)
  const short = [{ stepId: first.id, value: true }]
  const long = [...short, { stepId: dropOff.id, value: 'It made checkout easy.' }]
  const submission = (session: Session, answers: unknown[]) => ({
    sessionId: session.sessionId, sessionToken: session.sessionToken, loadTime: session.loadTime,
    idempotencyKey: 'experiment-' + session.sessionId, answers,
  })
  const submit = (session: Session, answers: unknown[]) => call<{ disposition: string; completionStepId: string }>(respondent + '/responses', submission(session, answers))
  expect((await request(respondent + '/responses', submission(a[0], short))).status).toBe(400)
  expect(await submit(a[0], long)).toMatchObject({ disposition: 'released', completionStepId: done.id })
  expect(await submit(a[0], long)).toMatchObject({ disposition: 'released', idempotent: true })
  expect(await submit(b[0], short)).toMatchObject({ disposition: 'released', completionStepId: done.id })
  expect(await submit(b[1], short)).toMatchObject({ disposition: 'released', completionStepId: done.id })
  expect(await call(respondent + '/responses', { ...submission(a[2], long), honeypot: 'spam' })).toMatchObject({ disposition: 'quarantined' })
  const quarantined = await env.DB.prepare('SELECT id FROM responses WHERE session_id = ?').bind(a[2].sessionId).first<{ id: string }>()

  // Advance the fixed observation cutoff without waiting for a wall clock minute.
  const past = new Date(Date.now() - 1000).toISOString()
  await env.DB.batch([
    env.DB.prepare('UPDATE completion_experiments SET stops_at = ? WHERE id = ?').bind(past, id),
    env.DB.prepare('UPDATE completion_experiment_sessions SET ends_at = ? WHERE experiment_id = ?').bind(past, id),
  ])
  await env.DB.prepare('UPDATE completion_experiment_responses SET ends_at = ? WHERE experiment_id = ? AND response_id = ?')
    .bind(past, id, quarantined!.id).run()
  expect(await submit(b[2], short)).toMatchObject({ disposition: 'released' })
  await call('/api/app/responses/' + quarantined!.id + '/release', {})
  await expire(a[1])
  await tick()
  expect(await env.DB.prepare('SELECT session_id FROM completion_experiment_sessions WHERE session_id = ?').bind(a[1].sessionId).first()).toBeNull()

  const ready = await read()
  expect(ready).toMatchObject({ state: 'ready', baseline: { starts: 3, result: { completions: 1, rate: 1 / 3 } }, variant: { starts: 3, result: { completions: 2, rate: 2 / 3 } } })
  expect(ready.baseline.result!.interval.lower).toBeCloseTo(0.06149, 5)
  expect(ready.baseline.result!.interval.upper).toBeCloseTo(0.79234, 5)
  expect(ready.variant.result!.interval.lower).toBeCloseTo(0.20766, 5)
  expect(ready.variant.result!.interval.upper).toBeCloseTo(0.93851, 5)

  expect((await request(winnerPath, { revisionId: unrelatedRevision })).status).toBe(409)
  await call(winnerPath, { revisionId: variant })
  expect(await read()).toMatchObject({ state: 'decided', winnerRevisionId: variant, baseline: ready.baseline, variant: ready.variant })
  expect((await request(winnerPath, { revisionId: baseline })).status).toBe(409)
  expect((await start(id)).revisionId).toBe(variant)
  expect((await start()).revisionId).toBe(unrelatedRevision)
  expect((await read()).variant).toEqual(ready.variant)
  const audit = (await env.DB.prepare('SELECT kind, actor_operator_id FROM audit_entries WHERE subject_id = ? ORDER BY created_at').bind(id).all()).results
  expect(audit.map(entry => entry.kind)).toEqual(['completion-experiment.approved', 'completion-experiment.winner-chosen'])
  expect(audit[0].actor_operator_id).toBeTruthy()
  expect(audit[1].actor_operator_id).toBe(audit[0].actor_operator_id)
  const erased = await env.DB.prepare('SELECT id FROM responses WHERE session_id = ?').bind(b[1].sessionId).first<{ id: string }>()
  await call('/api/app/responses/' + erased!.id, {}, 'DELETE')
  expect(await env.DB.prepare('SELECT response_id FROM completion_experiment_responses WHERE response_id = ?').bind(erased!.id).first()).toBeNull()
  expect(await read()).toMatchObject({
    state: 'decided', winnerRevisionId: variant, baseline: ready.baseline,
    variant: { starts: 3, result: { completions: 1, rate: 1 / 3 } },
  })

  const currentDraft = await draft()
  await call(root + '/draft/settings', { expectedVersion: currentDraft.flow.draftVersion,
    settings: { ...currentDraft.formSettings, identityMode: 'identified' } }, 'PUT')
  const identified = await publish()
  expect((await start()).revisionId).toBe(identified)
  expect((await request(respondent + '/sessions', { deviceClass: 'desktop', experimentId: id })).status).toBe(409)
  expect((await report()).proposals).toEqual([])
  expect((await read()).publicOpen).toBe(false)
}, 60_000)

contract('AGENT-008', 'uses measured question exits and attributable matrix quality flags as separate recommendation signals', async () => {
  const slug = 'question-effort-experiment'
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Question effort experiment', slug })
  const root = '/api/app/flows/' + flow.id
  const respondent = '/api/public/flows/' + slug
  const experiments = root + '/completion-experiments'
  const draft = () => call<BuilderDraft>(root + '/draft')
  const publish = async () => (await call<{ revision: { id: string } }>(root + '/publish', {
    expectedVersion: (await draft()).flow.draftVersion,
  })).revision.id
  const rows = [{ id: 'clarity', label: 'Clarity' }, { id: 'value', label: 'Value' }]
  for (const step of [
    { kind: 'question', questionType: 'long_text', prompt: 'Describe the entire visit', required: true },
    { kind: 'question', questionType: 'matrix', prompt: 'Rate this one item', required: true,
      questionSettings: { matrixRows: rows.slice(0, 1), matrixMode: 'single' },
      choices: [{ label: 'Good', value: 'good' }, { label: 'Poor', value: 'poor' }] },
    { kind: 'question', questionType: 'matrix', prompt: 'Rate each item', required: true,
      questionSettings: { matrixRows: rows, matrixMode: 'single' },
      choices: [{ label: 'Good', value: 'good' }, { label: 'Poor', value: 'poor' }] },
    { kind: 'completion', questionType: null, prompt: 'Thanks for the feedback' },
  ]) await call(root + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
  const initial = await draft()
  const [slow, singleRow, grid] = initial.steps
  await call(root + '/draft/settings', { expectedVersion: initial.flow.draftVersion,
    settings: { ...initial.formSettings, responseQuality: { straightLining: true } } }, 'PUT')
  const baseline = await publish()
  const singleOption = initial.choices.find(choice => choice.stepId === singleRow.id)!.id
  const option = initial.choices.find(choice => choice.stepId === grid.id)!.id
  const submitFlagged = async () => {
    const session = await call<Session>(respondent + '/sessions', { deviceClass: 'desktop' })
    const then = new Date(Date.now() - 40_000).toISOString()
    await env.DB.batch([
      env.DB.prepare('UPDATE respondent_sessions SET updated_at = ? WHERE id = ?').bind(then, session.sessionId),
      env.DB.prepare('UPDATE respondent_session_step_events SET created_at = ? WHERE session_id = ?').bind(then, session.sessionId),
    ])
    const credentials = { sessionId: session.sessionId, sessionToken: session.sessionToken }
    await call(respondent + '/sessions/advance', { ...credentials, stepId: singleRow.id })
    await call(respondent + '/sessions/advance', { ...credentials, stepId: grid.id })
    await call(respondent + '/sessions/advance', { ...credentials, stepId: grid.id })
    const gridArrival = new Date(Date.now() - 10_000).toISOString()
    await env.DB.batch([
      env.DB.prepare('UPDATE respondent_sessions SET updated_at = ? WHERE id = ?').bind(gridArrival, session.sessionId),
      env.DB.prepare('UPDATE respondent_session_step_events SET created_at = ? WHERE session_id = ? AND step_stable_id = ?')
        .bind(gridArrival, session.sessionId, grid.id),
    ])
    await matureLoad(session)
    const receipt = await call<{ disposition: string; responseId: string }>(respondent + '/responses', {
      ...credentials, loadTime: session.loadTime, idempotencyKey: 'effort-' + session.sessionId,
      answers: [{ stepId: slow.id, value: 'It took a little while.' },
        { stepId: singleRow.id, value: { [rows[0].id]: singleOption } },
        { stepId: grid.id, value: Object.fromEntries(rows.map(row => [row.id, option])) }],
    })
    expect(receipt.disposition).toBe('quarantined')
    return receipt.responseId
  }

  for (let index = 0; index < 4; index += 1) await submitFlagged()
  expect((await call<Report>(experiments)).proposals).toEqual([])
  const held = await submitFlagged()
  const proposals = (await call<Report>(experiments)).proposals
  expect(proposals).toHaveLength(2)
  const time = proposals.find(proposal => proposal.questionId === slow.id)
  expect(time).toMatchObject({ reached: 5, dropped: 0, straightLiningFlags: 0, timing: { exits: 5 } })
  expect(time!.timing!.meanSeconds).toBeGreaterThanOrEqual(40)
  expect(proposals.find(proposal => proposal.questionId === grid.id)).toMatchObject({
    reached: 5, dropped: 0, timing: { exits: 5 }, straightLiningFlags: 5, variants: [],
  })

  await call(root + '/draft', { stepId: grid.id, prompt: grid.prompt, required: false, expectedVersion: (await draft()).flow.draftVersion }, 'PUT')
  const variant = await publish()
  expect((await call<Report>(experiments)).proposals.find(proposal => proposal.questionId === grid.id)?.variants).toEqual([{ id: variant, number: 2 }])
  await call(experiments, { baselineRevisionId: baseline, variantRevisionId: variant, questionId: grid.id, startsPerVariant: 2, windowMinutes: 1 })
  await call('/api/app/responses/' + held + '/release', {})
  expect((await call<Report>(experiments)).proposals.map(proposal => proposal.questionId)).toEqual([slow.id])
  await call('/api/app/responses/' + held, {}, 'DELETE')
  expect(await env.DB.prepare('SELECT response_id FROM response_final_step_timing WHERE response_id = ?').bind(held).first()).toBeNull()
}, 60_000)
