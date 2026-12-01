import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/mail-capture.mjs'
import { matureLoad } from './load-time-fixture'
import type { BuilderDraft } from '../../src/core/app/api'
import type { ApprovalDecisionInput, ApprovalPlan, ExternalApproval, SubmissionApprovals } from '../../src/core/features/submissions/approvalModel'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
let ownerCookie = '', ownerId = '', requestCount = 0

function request(path: string, body?: unknown, cookie = ownerCookie) {
  return SELF.fetch('http://localhost' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Host: 'localhost', Origin: 'http://localhost', cookie, 'content-type': 'application/json', 'CF-Connecting-IP': `198.18.209.${++requestCount % 250}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'manual',
  })
}
async function call<T>(path: string, body?: unknown, cookie?: string): Promise<T> {
  const response = await request(path, body, cookie)
  expect(response.ok, response.ok ? undefined : await response.clone().text()).toBe(true)
  return response.json<T>()
}
async function signIn(email: string) {
  await call('/auth/magic-link', { email }, '')
  const inbox = await developmentInbox(path => SELF.fetch('http://localhost' + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), email)
  const login = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken }, '')
  expect(login.status).toBe(303)
  return login.headers.get('set-cookie')!.split(';')[0]
}
beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  await call('/health')
  const owner = (await env.DB.prepare('SELECT id,email FROM operators ORDER BY created_at,id LIMIT 1').first<{ id: string; email: string }>())!
  ownerId = owner.id
  ownerCookie = await signIn(owner.email)
})

contract('WORK-002', 'routes a $6,000 request to two approvers and audits one scoped external decision', async () => {
  const slug = 'purchase-' + crypto.randomUUID().slice(0, 8)
  const { id: flowId } = await call<{ id: string }>('/api/app/flows', { title: 'Purchase requests', slug })
  const root = `/api/app/flows/${flowId}`, inbox = root + '/submissions'
  for (const step of [
    { kind: 'question', questionType: 'currency', prompt: 'Purchase amount', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'Private reason', required: true },
    { kind: 'completion', questionType: null, prompt: 'Request received' },
  ]) {
    const draft = await call<BuilderDraft>(root + '/draft')
    await call(root + '/draft/steps', { expectedVersion: draft.flow.draftVersion, step })
  }
  const draft = await call<BuilderDraft>(root + '/draft')
  const [amount, reason] = draft.steps
  await call(root + '/publish', { expectedVersion: draft.flow.draftVersion })

  const reviewerEmail = `reviewer-${crypto.randomUUID()}@example.test`
  const reviewer = await call<{ id: string }>('/api/app/operators', { email: reviewerEmail, displayName: 'Finance reviewer' })
  const reviewerCookie = await signIn(reviewerEmail)
  const plan = inbox + '/approval-plan'
  expect((await request(plan, undefined, '')).status).toBe(401)
  expect(await call<ApprovalPlan>(plan)).toMatchObject({ version: 0, steps: [], fields: [{ id: amount.id }, { id: reason.id }] })
  const stages: ApprovalPlan['steps'] = [
    { stage: 1, reviewer: { kind: 'operator', operatorId: reviewer.id } },
    { stage: 2, reviewer: { kind: 'external', name: 'Jordan at Finance', allowedFields: [amount.id] },
      condition: { fieldId: amount.id, comparison: 'greater_than', value: 5000 } },
  ]
  expect((await request(plan, { version: 0, steps: [{ stage: 1, reviewer: { kind: 'operator', operatorId: 'foreign-operator' } }] })).status).toBe(409)
  expect((await request(plan, { version: 0, steps: [{ stage: 1, reviewer: { kind: 'external', name: 'Reviewer', allowedFields: ['foreign-field'] } }] })).status).toBe(400)
  expect(await call<ApprovalPlan>(plan, { version: 0, steps: stages })).toMatchObject({ version: 1, steps: stages })
  expect((await request(plan, { version: 0, steps: [] })).status).toBe(409)

  async function submit(value: string, privateReason: string) {
    const session = await call<{ sessionId: string; sessionToken: string; loadTime: string; revisionId: string }>(`/api/public/flows/${slug}/sessions`, { source: 'direct', deviceClass: 'desktop' }, '')
    await matureLoad(session)
    const receipt = await call<{ responseId: string; disposition: string }>(`/api/public/flows/${slug}/responses`, {
      ...session, idempotencyKey: 'approval-' + session.sessionId, answers: [{ stepId: amount.id, value }, { stepId: reason.id, value: privateReason }],
    }, '')
    expect(receipt.disposition).toBe('released')
    return receipt.responseId
  }

  const high = await submit('6000', 'Private renovation detail')
  const low = await submit('5000', 'Private replacement detail')
  const secondHigh = await submit('9000', 'Another private detail')
  const approvals = (id: string) => `${inbox}/${id}/approvals`
  const inspect = (id: string, cookie?: string) => call<SubmissionApprovals>(approvals(id), undefined, cookie)
  const approve: ApprovalDecisionInput = { decision: 'approved', comment: 'Budget checked.' }
  const auditQuery = `/api/app/audit?flowId=${flowId}&kind=submission.approval_decided`
  const initial = await inspect(high, reviewerCookie)
  expect(initial).toMatchObject({ status: 'pending', steps: [
    { stage: 1, state: 'ready', reviewer: 'Finance reviewer', canDecide: true },
    { stage: 2, state: 'waiting', reviewer: 'Jordan at Finance', canShare: false },
  ] })
  const [internal, external] = initial.steps
  expect((await request(`${approvals(high)}/${external.id}/link`, {})).status).toBe(409)
  expect((await request(`${approvals(high)}/${internal.id}/decision`, approve)).status).toBe(409)
  expect((await request(`${approvals(high)}/${internal.id}/decision`, approve, '')).status).toBe(401)
  expect((await call<SubmissionApprovals>(approvals(low))).steps).toHaveLength(1)

  await call(`${approvals(high)}/${internal.id}/decision`, approve, reviewerCookie)
  const second = await inspect(secondHigh, reviewerCookie)
  await call(`${approvals(secondHigh)}/${second.steps[0].id}/decision`, approve, reviewerCookie)
  expect((await inspect(high)).steps[1]).toMatchObject({ state: 'ready', canShare: true })

  const issue = () => call<{ path: string; expiresAt: string }>(`${approvals(high)}/${external.id}/link`, {})
  const publicDoor = `/api/approval/${high}/${external.id}`
  const oldToken = (await issue()).path.split('#')[1]
  const link = await issue(), token = link.path.split('#')[1]
  expect(link.path.startsWith(`/approval/${high}/${external.id}#`)).toBe(true)
  expect((await request(publicDoor + '/open', { token: oldToken }, '')).status).toBe(404)
  const tampered = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0')
  expect((await request(publicDoor + '/open', { token: tampered }, '')).status).toBe(404)
  const matched = await request(publicDoor + '/open', { token }, '')
  expect(matched.status).toBe(200)
  expect(matched.headers.get('cache-control')).toBe('no-store')
  expect(await matched.json<ExternalApproval>()).toEqual({
    reviewer: 'Jordan at Finance', fields: [{ id: amount.id, label: 'Purchase amount', answer: '$6,000.00' }],
  })
  const externalDecision: ApprovalDecisionInput = { decision: 'approved', comment: 'Funding confirmed.' }
  for (const mismatched of [`/api/approval/${secondHigh}/${external.id}`, `/api/approval/${secondHigh}/${second.steps[1].id}`]) {
    expect((await request(mismatched + '/open', { token }, '')).status).toBe(404)
    expect((await request(mismatched + '/decision', { token, ...externalDecision }, '')).status).toBe(404)
  }
  const externalPost = () => request(publicDoor + '/decision', { token, ...externalDecision }, '')
  const concurrent = await Promise.all([externalPost(), externalPost()])
  expect(concurrent.map(response => response.status).sort()).toEqual([200, 404])
  expect((await request(publicDoor + '/open', { token }, '')).status).toBe(404)
  expect((await externalPost()).status).toBe(404)

  const audited = await inspect(high)
  expect(audited).toMatchObject({ status: 'approved', steps: [
    { reviewer: 'Finance reviewer', ...approve, decidedAt: expect.any(String) },
    { reviewer: 'Jordan at Finance', ...externalDecision, decidedAt: expect.any(String) },
  ] })
  expect(await call(auditQuery)).toMatchObject({ rows: expect.arrayContaining([
    expect.objectContaining({ actor: { id: reviewer.id, name: 'Finance reviewer' }, createdAt: audited.steps[0].decidedAt, details: { decision: 'approved', reviewer: 'operator' } }),
    expect.objectContaining({ actor: null, createdAt: audited.steps[1].decidedAt, details: { decision: 'approved', reviewer: 'external' } }),
  ]) })
  expect((await call<{ rows: unknown[] }>(auditQuery)).rows).toHaveLength(3)

  await call(plan, { version: 1, steps: [
    { stage: 1, reviewer: { kind: 'operator', operatorId: reviewer.id } },
    { stage: 1, reviewer: { kind: 'operator', operatorId: ownerId } },
    stages[1],
  ] })
  expect((await inspect(high)).steps).toHaveLength(2)
  for (const decision of ['rejected', 'changes_requested'] as const) {
    const id = await submit('6000', 'Parallel review fixture')
    const [first, peer, later] = (await inspect(id)).steps
    expect([first.state, peer.state, later.state]).toEqual(['ready', 'ready', 'waiting'])
    await call(`${approvals(id)}/${peer.id}/decision`, approve)
    expect((await inspect(id)).steps.map(step => step.state)).toEqual(['ready', 'decided', 'waiting'])
    const input = { decision, comment: 'Please revisit the budget.' }
    await call(`${approvals(id)}/${first.id}/decision`, input, reviewerCookie)
    expect(await inspect(id)).toMatchObject({ status: decision, steps: [{ ...input }, { decision: 'approved' }, { state: 'closed' }] })
    expect((await request(`${approvals(id)}/${later.id}/link`, {})).status).toBe(409)
  }
}, 90_000)
