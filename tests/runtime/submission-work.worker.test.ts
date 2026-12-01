import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import type { SubmissionWork } from '../../src/core/features/submissions/work-model'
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

  const handoff = await readWork(await fixture.call(url, { ...input, kind: 'handoff' }), 201)
  expect(handoff.id).not.toBe(work.id)
  expect((await fixture.call(url + '/' + work.id, { action: 'cancel' })).status).toBe(409)
  const cancelled = await readWork(await fixture.call(url + '/' + handoff.id, { action: 'cancel' }))
  expect(cancelled.state).toBe('cancelled')
  expect(cancelled.deliveries.map(row => row.status)).toEqual(Array(4).fill('cancelled'))
})
