import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import { contract } from '../../src/test/contract'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/mail-capture.mjs'
import { matureLoad } from './load-time-fixture'
import { RespondentConfirmationDispatcher } from '../../src/core/features/notifications/confirmation-dispatcher'
import { ResponseEventDispatcher } from '../../src/core/features/webhooks/dispatcher'
import { baseMailSender } from '../../src/core/platform/mail/base.server'
import type { WorkerBindings } from '../../src/core/app/environment'
import type { BuilderDraft } from '../../src/core/app/api'
import type { ApprovalDecisionInput, ApprovalPlan, ExternalApproval, SubmissionApprovals } from '../../src/core/features/submissions/approvalModel'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
let ownerCookie = '', ownerId = '', requestCount = 0

function request(path: string, body?: unknown, cookie = ownerCookie, method = body === undefined ? 'GET' : 'POST') {
  return SELF.fetch('http://localhost' + path, {
    method,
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
    { kind: 'question', questionType: 'email', prompt: 'Receipt mailbox', required: true },
    { kind: 'completion', questionType: null, prompt: 'Request received' },
  ]) {
    const draft = await call<BuilderDraft>(root + '/draft')
    await call(root + '/draft/steps', { expectedVersion: draft.flow.draftVersion, step })
  }
  const draft = await call<BuilderDraft>(root + '/draft')
  const [amount, reason, email] = draft.steps
  const confirmation = { enabled: true, includeAnswers: false, answerTypes: [], emailStepId: email.id, subject: 'Purchase received', body: 'Thank you.' }
  expect((await request(root + '/draft/settings', {
    expectedVersion: draft.flow.draftVersion, settings: { ...draft.formSettings, confirmation,
      responseEdits: { enabled: true, deadline: new Date(Date.now() + 86400000).toISOString() } },
  }, ownerCookie, 'PUT')).ok).toBe(true)
  await call(root + '/publish', { expectedVersion: (await call<BuilderDraft>(root + '/draft')).flow.draftVersion })
  const { endpoint } = await call<{ endpoint: { id: string } }>('/api/app/webhooks', { flowId, url: 'http://127.0.0.1:9/approvals' })

  const reviewerEmail = `reviewer-${crypto.randomUUID()}@example.test`
  const reviewer = await call<{ id: string }>('/api/app/operators', { email: reviewerEmail, displayName: 'Finance reviewer' })
  const reviewerCookie = await signIn(reviewerEmail)
  const plan = inbox + '/approval-plan'
  expect((await request(plan, undefined, '')).status).toBe(401)
  expect(await call<ApprovalPlan>(plan)).toMatchObject({ version: 0, steps: [], fields: [{ id: amount.id }, { id: reason.id }, { id: email.id }] })
  const stages: ApprovalPlan['steps'] = [
    { stage: 1, reviewer: { kind: 'operator', operatorId: reviewer.id } },
    { stage: 2, reviewer: { kind: 'external', name: 'Jordan at Finance', allowedFields: [amount.id] },
      condition: { fieldId: amount.id, comparison: 'greater_than', value: 5000 } },
  ]
  expect((await request(plan, { version: 0, steps: [{ stage: 1, reviewer: { kind: 'operator', operatorId: 'foreign-operator' } }] })).status).toBe(409)
  expect((await request(plan, { version: 0, steps: [{ stage: 1, reviewer: { kind: 'external', name: 'Reviewer', allowedFields: ['foreign-field'] } }] })).status).toBe(400)
  expect(await call<ApprovalPlan>(plan, { version: 0, steps: stages, notifyRespondent: true })).toMatchObject({ version: 1, steps: stages, notifyRespondent: true })
  expect((await request(plan, { version: 0, steps: [] })).status).toBe(409)

  const mailbox = 'purchase-review-receipt@example.test'
  async function submit(value: string, privateReason: string, recipient = mailbox) {
    const session = await call<{ sessionId: string; sessionToken: string; loadTime: string; revisionId: string }>(`/api/public/flows/${slug}/sessions`, { source: 'direct', deviceClass: 'desktop' }, '')
    await matureLoad(session)
    const receipt = await call<{ responseId: string; disposition: string }>(`/api/public/flows/${slug}/responses`, {
      ...session, idempotencyKey: 'approval-' + session.sessionId, answers: [{ stepId: amount.id, value }, { stepId: reason.id, value: privateReason }, { stepId: email.id, value: recipient }],
    }, '')
    expect(receipt.disposition).toBe('released')
    return receipt.responseId
  }

  const high = await submit('6000', 'Private renovation detail')
  const low = await submit('5000', 'Private replacement detail')
  const editableMailbox = 'purchase-edit-receipt@example.test'
  const secondHigh = await submit('9000', 'Another private detail', editableMailbox)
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
  const foreignWorkspace = crypto.randomUUID(), foreignOperator = crypto.randomUUID()
  const foreignEmail = 'foreign-approval-reviewer@example.test', now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO workspaces(id,name,time_zone,created_at,updated_at) VALUES(?,?,?,?,?)')
      .bind(foreignWorkspace, 'Foreign approval workspace', 'UTC', now, now),
    env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,is_setup_operator,created_at,updated_at) VALUES(?,?,?,?,0,?,?)')
      .bind(foreignOperator, foreignWorkspace, foreignEmail, 'Foreign reviewer', now, now),
  ])
  const foreignCookie = await signIn(foreignEmail)
  expect((await request(plan, undefined, foreignCookie)).status).toBe(404)
  expect((await request(plan, { version: 1, steps: [] }, foreignCookie)).status).toBe(404)
  expect((await request(approvals(high), undefined, foreignCookie)).status).toBe(404)
  expect((await request(`${approvals(high)}/${internal.id}/decision`, approve, foreignCookie)).status).toBe(409)
  expect((await request(plan, { version: 1, steps: [{ stage: 1, reviewer: { kind: 'operator', operatorId: foreignOperator } }] })).status).toBe(409)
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
  expect((await request(`${approvals(high)}/${external.id}/link`, {}, foreignCookie)).status).toBe(409)
  expect((await request(`${approvals(high)}/${external.id}/link`, { unexpected: true })).status).toBe(400)
  const expiredToken = (await issue()).path.split('#')[1]
  await env.DB.prepare('UPDATE submission_approval_links SET expires_at=? WHERE step_id=?').bind('2000-01-01T00:00:00.000Z', external.id).run()
  expect((await request(publicDoor + '/open', { token: expiredToken }, '')).status).toBe(404)
  expect((await request(publicDoor + '/decision', { token: expiredToken, ...approve }, '')).status).toBe(404)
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

  const mail: Array<{ personalizations: Array<{ to: Array<{ email: string }> }>; subject: string; content: Array<{ value: string }> }> = []
  const notices: Array<{ type: string; responseId: string; approval?: { decision: string } }> = []
  const edge = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    if (url.hostname === '127.0.0.1' && url.pathname === '/approvals') {
      notices.push(JSON.parse(String(init?.body)))
      return new Response(null, { status: 204 })
    }
    if (url.hostname === 'api.sendgrid.com') {
      mail.push(JSON.parse(String(init?.body)))
      return new Response(null, { status: 202 })
    }
    throw new Error('Unexpected outbound request')
  })
  try {
    const secret = (env as unknown as WorkerBindings).SESSION_SECRET!
    const hooks = new ResponseEventDispatcher(env.DB, secret, true)
    const sender = baseMailSender({ kind: 'sendgrid', apiKey: 'synthetic-approvals-mail-edge', from: 'receipts@example.test' }, env.DB)
    const dispatch = new RespondentConfirmationDispatcher(env.DB, sender, 'receipts@example.test')
    await hooks.run()
    await dispatch.run()
    await dispatch.run()
  } finally { edge.mockRestore() }
  const delivered = notices.filter(event => event.type === 'approval.decided')
  expect(delivered).toHaveLength(3)
  expect(delivered.filter(event => event.responseId === high)).toHaveLength(2)
  expect(delivered.every(event => event.approval?.decision === 'approved')).toBe(true)
  expect(JSON.stringify(delivered)).not.toMatch(/Budget checked|Funding confirmed|renovation detail|receipt@example/)
  const deliveryLog = await call<{ deliveries: Array<{ eventType: string; status: string }> }>(`/api/app/webhooks/deliveries?endpointId=${endpoint.id}`)
  expect(deliveryLog.deliveries.filter(event => event.eventType === 'approval.decided').map(event => event.status)).toEqual(['confirmed', 'confirmed', 'confirmed'])
  const outcomes = mail.filter(message => message.subject === 'Submission review outcome')
  expect(outcomes).toHaveLength(1)
  expect(outcomes[0].personalizations[0].to).toEqual([{ email: mailbox }])
  expect(outcomes[0].content[0].value).toContain('Your submission was approved.')
  expect(JSON.stringify(outcomes)).not.toMatch(/Budget checked|Funding confirmed|renovation detail/)

  const secondLink = await call<{ path: string }>(`${approvals(secondHigh)}/${second.steps[1].id}/link`, {})
  const secondToken = secondLink.path.split('#')[1]
  const secondDoor = `/api/approval/${secondHigh}/${second.steps[1].id}`
  expect((await request(secondDoor + '/open', { token: secondToken }, '')).status).toBe(200)
  const editableReceipt = mail.find(message => message.personalizations[0].to[0].email === editableMailbox)!
  const editToken = editableReceipt.content.map(part => /[?&]edit=([a-f0-9]{64})/.exec(part.value)?.[1]).find(Boolean)
  expect(Boolean(editToken)).toBe(true)
  await call(`/api/public/flows/${slug}/edit`, {
    token: editToken, answers: [{ stepId: amount.id, value: '5000' }, { stepId: reason.id, value: 'Revised request' }, { stepId: email.id, value: editableMailbox }],
  }, '')
  expect((await request(secondDoor + '/open', { token: secondToken }, '')).status).toBe(404)
  expect((await request(secondDoor + '/decision', { token: secondToken, ...externalDecision }, '')).status).toBe(404)
  const revised = await inspect(secondHigh, reviewerCookie)
  expect(revised).toMatchObject({ status: 'pending',
    steps: [{ reviewer: 'Finance reviewer', decision: null, state: 'ready' }],
    priorDecisions: [{ version: 1, reviewer: 'Finance reviewer', ...approve, decidedAt: expect.any(String) }],
  })
  expect(revised.steps).toHaveLength(1)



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
  const parallel = await submit('6000', 'Parallel approval resumes after reviewer removal')
  const [departing, remaining, afterParallel] = (await inspect(parallel)).steps
  const replace = `${approvals(parallel)}/${departing.id}/reassign`
  expect((await request(replace, { operatorId: ownerId })).status).toBe(409)
  await call(`${approvals(parallel)}/${remaining.id}/decision`, approve)
  expect((await inspect(parallel)).steps[2].state).toBe('waiting')
  expect((await request(`/api/app/operators/${reviewer.id}`, undefined, ownerCookie, 'DELETE')).ok).toBe(true)
  expect((await inspect(parallel)).steps[0]).toMatchObject({ state: 'unassigned', canDecide: false })
  expect((await request(replace, { operatorId: ownerId }, foreignCookie)).status).toBe(409)
  expect((await request(replace, { operatorId: foreignOperator })).status).toBe(409)
  expect((await call<SubmissionApprovals>(replace, { operatorId: ownerId })).steps[0]).toMatchObject({ state: 'ready', canDecide: true })
  expect((await request(replace, { operatorId: ownerId })).status).toBe(409)
  expect(await call(`/api/app/audit?flowId=${flowId}&kind=submission.approval_reassigned`)).toMatchObject({
    rows: [expect.objectContaining({ actor: { id: ownerId, name: expect.any(String) } })],
  })
  await call(`${approvals(parallel)}/${departing.id}/decision`, approve)
  expect((await inspect(parallel)).steps[2]).toMatchObject({ id: afterParallel.id, state: 'ready', canShare: true })
  expect((await request(`/api/app/responses/${secondHigh}`, undefined, ownerCookie, 'DELETE')).status).toBe(204)
  expect((await request(approvals(secondHigh))).status).toBe(404)
  expect(await env.DB.prepare('SELECT id FROM submission_approval_steps WHERE response_id=?').bind(secondHigh).first()).toBeNull()
  expect(await env.DB.prepare('SELECT step_id FROM submission_approval_links WHERE step_id=?').bind(second.steps[1].id).first()).toBeNull()
  expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
}, 90_000)
