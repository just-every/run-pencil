import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import { contract } from '../../src/test/contract'
import type { SubmissionWork } from '../../src/core/features/submissions/work-model'
import type { SubmissionDetail, SubmissionRead } from '../../src/core/features/submissions/model'
import type { WorkerBindings } from '../../src/core/app/environment'
import worker from '../../src/core/app/worker'
import { actionsHttp } from './actions-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

async function submission(fixture: Awaited<ReturnType<typeof actionsHttp>>) {
  await fixture.respond('Short', 'Private respondent answer')
  const root = `/api/app/flows/${fixture.flowId}`
  const ledger = await (await fixture.call(root + '/ledger')).json<{ responses: { id: string }[] }>()
  return root + '/submissions/' + ledger.responses[0].id + '/work'
}

function schedule(fixture: Awaited<ReturnType<typeof actionsHttp>>) {
  return { kind: 'approval', assigneeId: fixture.owner.operatorId, escalationId: fixture.lead.operatorId,
    reminderMinutes: [60, 120, 240], deadlineMinutes: 180 }
}

async function readWork(response: Response, status = 200) {
  expect(response.status, await response.clone().text()).toBe(status)
  return (await response.json<{ work: SubmissionWork }>()).work
}

async function readInbox(call: Awaited<ReturnType<typeof actionsHttp>>['call'], workUrl: string) {
  const response = await call(workUrl.slice(0, -'/work'.length))
  expect(response.status).toBe(200)
  return (await response.json<SubmissionDetail>()).submission
}

async function setInboxStatus(call: Awaited<ReturnType<typeof actionsHttp>>['call'], workUrl: string, statusId: string, version?: number) {
  const inbox = await readInbox(call, workUrl)
  return call(workUrl.replace(/\/[^/]+\/work$/, '/bulk'), {
    responses: [{ id: inbox.responseId, version: version ?? inbox.version }], changes: { statusId },
  })
}

contract(['WORK-004', 'BASE-ACCESS-004'], 'submission work is scoped to a released submission and active workspace operators, and closing it cancels queued mail', async () => {
  const fixture = await actionsHttp()
  const url = await submission(fixture)
  const outsider = await actionsHttp()
  const input = schedule(fixture)
  expect((await fixture.call(url, input, { auth: false })).status).toBe(401)
  expect((await outsider.call(url)).status).toBe(404)
  expect((await outsider.call(url, input)).status).toBe(409)
  expect((await fixture.call(url, { ...input, escalationId: outsider.lead.operatorId })).status).toBe(409)
  expect((await fixture.call(url, { ...input, reminderMinutes: [60, 60] })).status).toBe(400)
  expect(await readWork(await fixture.call(url))).toBeNull()
  const work = await readWork(await fixture.call(url, input), 201)
  expect(work).toMatchObject({ kind: 'approval', state: 'pending', canFinish: false, deliveries: [
    { kind: 'reminder', status: 'pending' }, { kind: 'reminder', status: 'pending' },
    { kind: 'escalation', status: 'pending' }, { kind: 'reminder', status: 'pending' },
  ] })
  expect((await fixture.call(url, input)).status).toBe(409)
  expect((await fixture.call(url + '/' + work.id, { action: 'finish' })).status).toBe(403)
  const approved = await readWork(await fixture.as(fixture.owner.token)(url + '/' + work.id, { action: 'finish' }))
  expect(approved.state).toBe('approved')
  expect(approved.deliveries.map(row => row.status)).toEqual(Array(4).fill('cancelled'))
  expect((await readInbox(fixture.call, url)).statusId).toBe('approved')

  const handoff = await readWork(await fixture.call(url, { ...input, kind: 'handoff' }), 201)
  expect(handoff.id).not.toBe(work.id)
  expect((await fixture.call(url + '/' + work.id, { action: 'cancel' })).status).toBe(409)
  const cancelled = await readWork(await fixture.call(url + '/' + handoff.id, { action: 'cancel' }))
  expect(cancelled.state).toBe('cancelled')
  expect(cancelled.deliveries.map(row => row.status)).toEqual(Array(4).fill('cancelled'))
})

contract('WORK-004', 'closing through inbox statuses stops mail atomically without attributing an approval to another operator', async () => {
  const fixture = await actionsHttp()
  const url = await submission(fixture)
  const input = schedule(fixture)
  const approval = await readWork(await fixture.call(url, input), 201)
  const inbox = await readInbox(fixture.call, url)
  expect((await setInboxStatus(fixture.call, url, 'approved', inbox.version - 1)).status).toBe(409)
  expect(await readWork(await fixture.call(url))).toMatchObject({ id: approval.id, state: 'pending' })
  expect((await setInboxStatus(fixture.call, url, 'approved')).status).toBe(200)
  expect(await readWork(await fixture.call(url))).toMatchObject({ id: approval.id, state: 'cancelled' })

  const handoff = await readWork(await fixture.call(url, { ...input, kind: 'handoff', assigneeId: input.escalationId, escalationId: input.assigneeId }), 201)
  expect((await setInboxStatus(fixture.call, url, 'approved')).status).toBe(200)
  expect(await readWork(await fixture.call(url))).toMatchObject({ id: handoff.id, state: 'pending' })
  expect((await setInboxStatus(fixture.call, url, 'done')).status).toBe(200)
  const completed = await readWork(await fixture.call(url))
  expect(completed).toMatchObject({ id: handoff.id, state: 'completed' })
  expect(completed.deliveries.map(row => row.status)).toEqual(Array(4).fill('cancelled'))
})

type Mail = { subject: string; personalizations: { to: { email: string }[] }[]; headers: Record<string, string>; custom_args: { rer_delivery_id: string } }
const mailBindings = { MAIL_PROVIDER: 'sendgrid', MAIL_API_KEY: crypto.randomUUID(), MAIL_FROM: 'no-reply@example.test',
  APP_ORIGIN: 'https://forms.example.test', SEED_ADMIN_EMAIL: 'admin@example.test', SEED_SAMPLE_DATA: 'false' }

async function tick(time: string, concurrent = false) {
  vi.setSystemTime(new Date(time))
  const scheduled = () => worker.scheduled!({ scheduledTime: Date.parse(time), cron: '* * * * *', noRetry() {} } as ScheduledController,
    { ...env, ...mailBindings } as unknown as WorkerBindings, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext)
  if (concurrent) await Promise.all([scheduled(), scheduled()])
  else await scheduled()
}

contract(['WORK-004', 'WS-002', 'BASE-OPS-003'], 'two approval reminders and one escalation follow the workspace clock, and approval and handoff cancellation stop future mail', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-02T12:30:00.000Z'))
  const messages: Mail[] = []
  const sender = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    const message = JSON.parse(String(options?.body)) as Mail
    if (message.subject.startsWith('Submission ')) messages.push(message)
    return new Response(null, { status: message.subject === 'Submission handoff reminder' ? 429 : 202 })
  })
  try {
    const fixture = await actionsHttp()
    const url = await submission(fixture)
    await env.DB.prepare("UPDATE workspaces SET time_zone='America/New_York' WHERE id=?").bind(fixture.workspaceId).run()
    await env.DB.prepare('UPDATE oa_sessions SET expires_at=? WHERE id IN (?,?)')
      .bind(Date.parse('2026-12-05T00:00:00Z'), fixture.owner.sessionId, fixture.lead.sessionId).run()
    const input = schedule(fixture)
    const approval = await readWork(await fixture.call(url, input), 201)

    await tick('2026-12-02T13:59:00.000Z')
    expect(messages).toHaveLength(0)
    expect((await readWork(await fixture.call(url))).deliveries[0]).toMatchObject({ status: 'pending', attempts: 0 })
    for (const [time, count] of [['14:00', 1], ['14:30', 2], ['15:30', 3]] as const) {
      const instant = `2026-12-02T${time}:00.000Z`
      await tick(instant, true)
      await tick(instant)
      expect(messages).toHaveLength(count)
    }
    expect(messages.map(message => message.subject)).toEqual(['Submission approval reminder', 'Submission approval reminder', 'Submission approval overdue'])
    expect(messages.map(message => message.personalizations[0].to[0].email)).toEqual(
      [fixture.owner, fixture.owner, fixture.lead].map(operator => `${operator.operatorId}@operators.example.test`))
    expect(messages.map(message => message.custom_args.rer_delivery_id)).toEqual(approval.deliveries.slice(0, 3).map(delivery => delivery.id))
    expect(messages.every(message => message.headers['Auto-Submitted'] === 'auto-generated')).toBe(true)
    expect(JSON.stringify(messages)).not.toContain('Private respondent answer')
    const responseId = url.split('/').at(-2)!
    expect(JSON.stringify(messages)).toContain(`/app/flows/${fixture.flowId}/inbox?submission=${responseId}`)
    const linked = await (await fixture.call(`/api/app/flows/${fixture.flowId}/ledger?responseId=${responseId}`)).json<{ responses: { id: string }[] }>()
    expect(linked.responses.map(response => response.id)).toEqual([responseId])

    expect((await readWork(await fixture.call(url))).canFinish).toBe(true)
    const approvalResult = await setInboxStatus(fixture.as(fixture.owner.token), url, 'approved')
    expect(approvalResult.status).toBe(200)
    expect((await approvalResult.json<SubmissionRead>()).submissions[0].statusId).toBe('approved')
    const approved = await readWork(await fixture.call(url))
    expect(approved.state).toBe('approved')
    expect(approved.deliveries.map(delivery => delivery.status)).toEqual(['sent', 'sent', 'sent', 'cancelled'])
    await tick('2026-12-02T16:31:00.000Z')
    expect(messages).toHaveLength(3)

    const handoff = await readWork(await fixture.call(url, { ...input, kind: 'handoff' }), 201)
    await tick('2026-12-02T17:31:00.000Z')
    expect(messages.at(-1)?.subject).toBe('Submission handoff reminder')
    expect(messages).toHaveLength(4)
    expect((await readWork(await fixture.call(url))).deliveries[0]).toMatchObject({ status: 'pending', attempts: 1 })
    const cancelled = await readWork(await fixture.call(url + '/' + handoff.id, { action: 'cancel' }))
    expect(cancelled.deliveries.map(delivery => delivery.status)).toEqual(Array(4).fill('cancelled'))
    await tick('2026-12-02T17:32:00.000Z')
    await tick('2026-12-03T14:00:00.000Z')
    expect(messages).toHaveLength(4)

    const audit = await (await fixture.call(`/api/app/audit?flowId=${fixture.flowId}&limit=50`)).json<{ rows: { kind: string; actor: unknown; details: Record<string, string> }[] }>()
    expect(audit.rows.filter(row => row.kind === 'submission.work_mail' && row.details.status === 'sent')).toHaveLength(3)
    expect(audit.rows).toContainEqual(expect.objectContaining({ kind: 'submission.work_closed', actor: expect.any(Object), details: { state: 'approved' } }))

    const restored = await readWork(await fixture.call(url, { ...input, kind: 'handoff' }), 201)
    // Archive restoration keeps delivery records with sending disabled.
    await env.DB.prepare('UPDATE submission_work_items SET armed=0 WHERE id=?').bind(restored.id).run()
    await tick('2026-12-03T18:00:00.000Z')
    expect(messages).toHaveLength(4)
    expect(await readWork(await fixture.call(url))).toMatchObject({ paused: true, state: 'pending' })
    expect((await fixture.call('/api/app/responses/' + responseId, undefined, { method: 'DELETE' })).status).toBe(204)
    expect((await fixture.call(url)).status).toBe(404)
    for (const workId of [approval.id, handoff.id, restored.id]) {
      const count = await env.DB.prepare('SELECT count(*) AS n FROM submission_work_mail WHERE work_id=?').bind(workId).first()
      expect(count).toEqual({ n: 0 })
    }
  } finally {
    sender.mockRestore()
    vi.useRealTimers()
  }
})
