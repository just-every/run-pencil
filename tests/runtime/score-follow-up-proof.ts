import { env } from 'cloudflare:test'
import { expect } from 'vitest'
import type { BuilderDraft, FlowResults } from '../../src/core/app/api'
import type { SubmissionDetail, SubmissionOptions } from '../../src/core/features/submissions/model'
import { matureLoad } from './load-time-fixture'

type Call = <T>(path: string, data?: unknown, method?: string) => Promise<T>
type Request = (path: string, data?: unknown, method?: string, signedIn?: boolean) => Promise<Response>

export async function scoreFollowUpProof(call: Call, request: Request) {
  const slug = 'follow-up-' + crypto.randomUUID().slice(0, 8)
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Post-visit feedback', slug })
  const root = '/api/app/flows/' + flow.id, inbox = root + '/submissions', publicRoot = '/api/public/flows/' + slug
  const steps = [
    ...['nps', 'csat', 'ces'].map(questionType => ({ kind: 'question', questionType, prompt: questionType, required: true })),
    { kind: 'question', questionType: 'email', prompt: 'Optional address', required: false },
    { kind: 'question', questionType: 'consent', prompt: 'May we follow up?', required: false,
      questionSettings: { purpose: 'feedback_follow_up', statement: 'You may email me about this feedback.' } },
    { kind: 'completion', questionType: null, prompt: 'Thank you' },
  ]
  for (const step of steps) {
    const draft = await call<BuilderDraft>(root + '/draft')
    await call(root + '/draft/steps', { expectedVersion: draft.flow.draftVersion, step })
  }
  const draft = await call<BuilderDraft>(root + '/draft')
  await call(root + '/publish', { expectedVersion: draft.flow.draftVersion })
  const assignee = (await env.DB.prepare('SELECT id FROM operators ORDER BY created_at,id LIMIT 1').first<{id:string}>())!
  const rule = { metric: 'nps', threshold: 6, assigneeId: assignee.id, deadlineHours: 24 }
  const setRule = (data: typeof rule | null) => call(inbox + '/follow-up-rule', { rule: data })
  expect((await request(inbox + '/follow-up-rule', { rule }, 'POST', false)).status).toBe(401)
  expect((await request(inbox + '/follow-up-rule', { rule: { ...rule, metric: 'csat', threshold: 6 } })).status).toBe(400)
  const foreign = crypto.randomUUID(), now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspaces(id,name,time_zone,created_at,updated_at) VALUES(?,'Other business','UTC',?,?)").bind(foreign, now, now),
    env.DB.prepare("INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at) VALUES(?,?,?,'Other reviewer',?,?)")
      .bind(foreign, foreign, foreign + '@example.test', now, now),
  ])
  expect((await request(inbox + '/follow-up-rule', { rule: { ...rule, assigneeId: foreign } })).status).toBe(404)
  await setRule(rule)
  expect((await call<SubmissionOptions>(inbox + '/options')).followUpRule).toEqual(rule)

  async function submit(scores: number[], consent: boolean, invitationToken?: string, quarantined = false) {
    const session = await call<{sessionId:string;sessionToken:string;loadTime:string}>(publicRoot + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
    await matureLoad(session)
    const values = [...scores, 'answer-only@example.test', consent]
    const body = { ...session, invitationToken, honeypot: quarantined ? 'robot' : '', idempotencyKey: 'score-' + session.sessionId,
      answers: values.map((value, i) => ({ stepId: draft.steps[i].id, value })) }
    const receipt = await call<{ responseId: string; disposition: string }>(publicRoot + '/responses', body)
    expect(receipt.disposition).toBe(quarantined ? 'quarantined' : 'released')
    return { id: receipt.responseId, retry: () => call(publicRoot + '/responses', body) }
  }
  async function invite(email: string) {
    const contact = await call<{id:string}>('/api/app/distribution/contacts', { name: 'Survey recipient', email })
    await call(root + '/distribution', { contactIds: [contact.id], commandKey: crypto.randomUUID() })
    return (await env.DB.prepare('SELECT token,opt_out_token AS optOut FROM invitation_participants WHERE contact_id=?').bind(contact.id).first<{token:string;optOut:string}>())!
  }
  const detail = (id: string) => call<SubmissionDetail>(inbox + '/' + id)
  const results = async (filter = '') => (await call<FlowResults>(root + '/results' + filter)).followUp
  const outcome = (id: string, version: number, contacted: boolean) => ({ path: inbox + '/' + id + '/outcome', data: { version, contacted, outcome: contacted ? 'Agreed on a replacement.' : 'Reviewed internally.' } })
  const anonymous = await submit([6, 4, 6], true)
  expect(await anonymous.retry()).toMatchObject({ responseId: anonymous.id, idempotent: true })
  const anonDetail = await detail(anonymous.id)
  expect(anonDetail).toMatchObject({ submission: { version: 1, assignee: { id: assignee.id } },
    followUp: { metric: 'nps', score: 6, permission: 'anonymous', contactEmail: null, closedAt: null, isAssignee: true } })
  expect(Date.parse(anonDetail.followUp!.dueAt) - Date.parse(anonDetail.submission.updatedAt!)).toBe(24 * 60 * 60 * 1000)
  const invalid = outcome(anonymous.id, 1, true)
  expect((await request(invalid.path, invalid.data)).status).toBe(409)

  const high = await submit([7, 1, 1], true)
  expect((await detail(high.id)).followUp).toBeNull()
  const email = slug + '@example.test', participant = await invite(email)
  const identified = await submit([2, 5, 7], true, participant.token)
  expect((await detail(identified.id)).followUp).toMatchObject({ permission: 'permitted', contactEmail: email, metric: 'nps', score: 2 })
  expect(await results()).toEqual({ qualifying: 2, onTime: 0, rate: 0 })
  const open = await call<{total:number}>(root + '/ledger?followUp=open&workflowAssignee=' + assignee.id)
  expect(open.total).toBe(2)
  const record = outcome(identified.id, 1, true)
  await call(record.path, record.data)
  expect((await request(record.path, record.data)).status).toBe(409)
  expect((await detail(identified.id)).followUp).toMatchObject({ outcome: record.data.outcome, contactedAt: expect.any(String), closedAt: expect.any(String) })
  expect(await results()).toEqual({ qualifying: 2, onTime: 1, rate: 0.5 })
  expect(await results('?source=invitation')).toEqual({ qualifying: 1, onTime: 1, rate: 1 })
  await call('/api/public/optout', { token: participant.optOut })
  expect((await detail(identified.id)).followUp).toMatchObject({ permission: 'opted-out', contactEmail: null })
  const review = outcome(anonymous.id, 1, false)
  await call(review.path, review.data)
  expect(await results()).toEqual({ qualifying: 2, onTime: 1, rate: 0.5 })

  await setRule({ ...rule, metric: 'csat', threshold: 2 })
  const declined = await invite('declined-' + email)
  const csat = await submit([10, 2, 7], false, declined.token)
  expect((await detail(csat.id)).followUp).toMatchObject({ metric: 'csat', score: 2, permission: 'not-granted', contactEmail: null })
  await setRule({ ...rule, metric: 'ces', threshold: 3, deadlineHours: 1 })
  const held = await submit([10, 5, 3], true, undefined, true)
  expect(await results()).toMatchObject({ qualifying: 3 })
  await call('/api/app/responses/' + held.id + '/release', {})
  expect((await detail(held.id)).followUp).toMatchObject({ metric: 'ces', score: 3, permission: 'anonymous' })
  expect((await detail(anonymous.id)).followUp?.dueAt).toBe(anonDetail.followUp!.dueAt)
  const reviewer = await call<{id:string}>('/api/app/operators', { email: 'reviewer-' + email, displayName: 'Follow-up reviewer' })
  await setRule({ ...rule, assigneeId: reviewer.id })
  const lateRecipient = await invite('late-' + email)
  const late = await submit([1, 4, 6], true, lateRecipient.token)
  const assigned = await detail(late.id)
  expect(assigned).toMatchObject({ submission: { assignee: { id: reviewer.id } }, followUp: { isAssignee: false } })
  const wrongActor = outcome(late.id, assigned.submission.version, true)
  expect((await request(wrongActor.path, wrongActor.data)).status).toBe(409)
  await call(inbox + '/bulk', { responses: [{ id: late.id, version: assigned.submission.version }], changes: { assigneeId: assignee.id } })
  // Move only this fixture's deadline into the past instead of waiting a real day.
  await env.DB.prepare("UPDATE submission_workflows SET due_at='2001-01-01T00:00:00.000Z' WHERE response_id=?").bind(late.id).run()
  const overdue = outcome(late.id, (await detail(late.id)).submission.version, true)
  await call(overdue.path, overdue.data)
  expect((await detail(late.id)).followUp).toMatchObject({ contactedAt: expect.any(String), outcome: overdue.data.outcome })
  expect(await results()).toEqual({ qualifying: 5, onTime: 1, rate: 0.2 })
  await setRule(null)
  expect((await detail((await submit([0, 1, 1], true)).id)).followUp).toBeNull()
  await call('/api/app/responses/' + identified.id, undefined, 'DELETE')
  expect(await results()).toEqual({ qualifying: 4, onTime: 0, rate: 0 })
}
