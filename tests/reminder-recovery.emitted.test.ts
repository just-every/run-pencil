import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { scoreForm } from './agent-door/follow-up-fixture.mjs'
import { signedWorker } from './helpers/signed-worker'

async function fixture() {
  const invitations = new Map<string, string>()
  const attempts: string[] = []
  const replies: (Response | Error)[] = []
  const worker = await signedWorker(async request => {
    if (request.url !== 'https://mail.example.test/api/managed-mail/send') throw new Error('Unexpected destination')
    const { to, subject, text } = await request.json()
    if (subject === 'Your requested reminder') {
      attempts.push(text)
      const reply = replies.shift()
      if (reply instanceof Error) throw reply
      return reply ?? new Response(null, { status: 202 })
    }
    if (text.includes('/i/')) invitations.set(to, text.match(/\/i\/([a-f0-9]+)/)[1])
    return new Response(null, { status: 202 })
  })
  const { api, door } = worker
  try {
    const clock = (offset: number) => new Date(Date.now() + offset * 3600000).toISOString().slice(11, 16)
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(-2), sendingWindowEnd: clock(2) }, 'PUT')
    const { flowId, steps, path, slug } = await scoreForm(api)
    const base = '/api/public/flows/' + slug
    const list = async (token?: string) => {
      const call = await door.tool('pencil.flows.resume_requests', { flowId }, { token })
      expect(/@|sessionId|checkoutUrl|answers|resume=|\/i\/|optout|[a-f0-9]{64}/i.test(JSON.stringify(call.body))).toBe(false)
      return call.result.structuredContent.items
    }
    const save = async (job = false) => {
      const email = randomUUID() + '@example.test'
      let id
      if (job) {
        const revisionId = (await door.tool('pencil.flows.read', { flowId })).result.structuredContent.flow.currentPublishedRevisionId
        const invite = await door.tool('pencil.flows.invite', { flowId, revisionId, idempotency_key: randomUUID(),
          recipient: { email, authorized: true, reminder: false, reference: randomUUID() } })
        expect((await door.decideApproval(invite)).body.approval.state).toBe('executed')
      } else {
        id = (await api('/api/app/distribution/contacts', { name: 'Synthetic', email })).id
        await api(path + '/distribution', { contactIds: [id], commandKey: randomUUID() })
      }
      const invitationToken = invitations.get(email)
      const { sessionId, sessionToken } = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
      const save = { invitationToken, sessionId, sessionToken, commandKey: randomUUID() }
      await api(base + '/sessions/save', { ...save, email, currentStepId: steps[1].id, answers: [{ stepId: steps[0].id, value: 2 }] })
      await api(base + '/resume/reminder', { ...save, kind: 'form' })
      return { id, invitationToken, sessionId }
    }
    const send = (args: object, token?: string) => door.tool('pencil.flows.send_resume_reminder', args, { token })
    const last = async () => (await list()).at(-1)
    const args = ({ revisionId, requestId, version, review }: Record<string, unknown>) =>
      ({ flowId, revisionId, requestId, review, expected_revision: version, idempotency_key: randomUUID() })
    const tick = async () => expect((await (await worker.runtime.getWorker()).scheduled({ scheduledTime: Date.now() })).outcome).toBe('ok')
    const refuse = async (status = 429, delay = '0', token?: string) => {
      replies.push(new Response('private@example.test', { status, headers: { 'Retry-After': delay } }))
      const original = args(await last())
      const call = await send(original, token)
      if (call.result.resultType === 'input_required') expect((await door.decideApproval(call)).body.approval.state).toBe('executed')
      else expect(call.result.structuredContent.delivery).toBe('queued')
      await tick()
      return original
    }
    return { worker, api, door, base, path, save, list, last, args, send, tick, refuse, attempts, replies }
  } catch (error) { await worker.runtime.dispose(); throw error }
}

contract(['PART-002', 'DIST-004'], 'only a confirmed rate limit permits a fresh signed reminder decision', async () => {
  const { worker, door, api, base, save, refuse, list, last, args, send, tick, attempts } = await fixture()
  try {
    const { sessionId } = await save()
    const before = Date.now()
    const original = await refuse(429, '3')
    const limited = await last()
    expect(limited).toMatchObject({ delivery: 'rate_limited', review: null, requestId: original.requestId })
    expect(Date.parse(limited.retryAt)).toBeGreaterThanOrEqual(before + 3000)
    const token = attempts[0].match(/resume=([a-f0-9]+)/)![1]
    expect((await api(base + '/resume', { token })).state).toBe('unavailable')
    expect(await list(await accessToken(door, { consent: randomUUID() }))).toEqual([])
    const forged = { ...args(limited), review: { ...original.review as object, version: limited.version, retryAt: limited.retryAt } }
    expect((await send(forged)).result.isError).toBe(true)
    await worker.restart()
    await new Promise(resolve => setTimeout(resolve, Date.parse(limited.retryAt) - Date.now() + 50))
    await tick()
    expect(attempts.length).toBe(1)
    const fresh = await last()
    expect(fresh.review).toMatchObject({ version: limited.version, retryAt: limited.retryAt })
    const tampered = { ...args(fresh), review: { ...fresh.review, retryAt: fresh.expiresAt } }
    expect((await send(tampered)).result.isError).toBe(true)
    const [left, right] = await Promise.all([send(args(fresh)), send(args(fresh)), tick()])
    expect([left, right].filter(call => call.result?.structuredContent?.delivery === 'queued')).toHaveLength(1)
    await Promise.all([tick(), tick()])
    expect(await last()).toMatchObject({ delivery: 'accepted', review: null, retryAt: null })
    expect((await send(original)).result.isError).toBeFalsy()
    expect((await send(args(fresh))).result.isError).toBe(true)
    await tick()
    expect(attempts.length).toBe(2)
    expect(attempts[1] === attempts[0]).toBe(true)
    expect((await api(base + '/resume', { token })).sessionId === sessionId).toBe(true)
  } finally { await worker.runtime.dispose() }
}, 30000)

contract(['DIST-004'], 'permanent, historical and uncertain outcomes stay spent across restarts', async () => {
  const { worker, save, refuse, last, args, send, tick, attempts, replies } = await fixture()
  try {
    for (const status of [422, 503]) {
      await save()
      const original = await refuse(status)
      expect(await last()).toMatchObject({ delivery: status === 422 ? 'rejected' : 'unknown', review: null, retryAt: null })
      if (status === 422) {
        expect((await last()).reason).toBe('provider_rejected')
        const db = await worker.runtime.getD1Database('DB')
        await db.prepare('UPDATE resume_reminders SET reason=NULL WHERE id=?').bind(original.requestId).run()
      }
      await worker.restart()
      expect((await last()).review).toBeNull()
      expect((await send({ ...original, idempotency_key: randomUUID() })).result.isError).toBe(true)
      await tick()
    }
    expect(attempts.length).toBe(2)
    await save()
    await refuse()
    const retry = args(await last())
    expect((await send(retry)).result.structuredContent.delivery).toBe('queued')
    replies.push(new Error('Lost acknowledgement'))
    await Promise.all([tick(), tick()])
    await worker.restart()
    expect(await last()).toMatchObject({ delivery: 'unknown', retryAt: null, review: null })
    expect((await send({ ...retry, idempotency_key: randomUUID() })).result.isError).toBe(true)
    await tick()
    expect(attempts.length).toBe(4)
    expect(attempts[2] === attempts[3]).toBe(true)
  } finally { await worker.runtime.dispose() }
}, 30000)

contract(['PART-002', 'DIST-004'], 'a refused reminder cannot outlive its permission, recipient or publication', async () => {
  const { worker, api, base, path, save, refuse, last, send, args, tick, attempts } = await fixture()
  try {
    const db = await worker.runtime.getD1Database('DB')
    await save()
    const afterExpiry = new Date(Date.now() + 40 * 86400000).toUTCString()
    const expired = await refuse(429, afterExpiry)
    expect(await last()).toMatchObject({ retryAt: new Date(afterExpiry).toISOString(), review: null })
    await db.prepare("UPDATE resume_reminders SET expires_at='2001-01-01T00:00:00.000Z' WHERE id=?").bind(expired.requestId).run()
    expect(await last()).toMatchObject({ progress: 'expired', review: null })
    for (const change of ['expire', 'withdraw', 'replace', 'publish']) {
      const { invitationToken, id } = await save()
      await refuse()
      const command = args(await last())
      expect((await send(command)).result.structuredContent.delivery).toBe('queued')
      if (change === 'expire') await db.prepare("UPDATE resume_reminders SET expires_at='2001-01-01T00:00:00.000Z' WHERE id=?").bind(command.requestId).run()
      if (change === 'withdraw') await api(base + '/resume/reminder', { kind: 'withdraw', invitationToken })
      if (change === 'replace') await api('/api/app/distribution/contacts/' + id, { name: 'Changed', email: 'new@example.test' }, 'PUT')
      if (change === 'publish') await api(path + '/publish', { expectedVersion: (await api(path + '/draft')).flow.draftVersion })
      await tick()
      expect(await last()).toMatchObject({ delivery: 'cancelled', review: null })
    }
    expect(attempts.length).toBe(5)
  } finally { await worker.runtime.dispose() }
}, 40000)

contract(['DIST-004'], 'a manager can renew access but revocation and Stop survive re-pairing', async () => {
  const { worker, door, save, refuse, list, args, send, tick, attempts } = await fixture()
  const manager = (consent = randomUUID()) => accessToken(door, { client_id: 'rer-business', consent })
  try {
    for (const change of ['revoke', 'repair']) {
      const consent = randomUUID()
      await save()
      await refuse(429, '0', await manager(consent))
      const fresh = (await list(await manager())).at(-1)
      expect((await send(args(fresh), await manager())).result.structuredContent.delivery).toBe('queued')
      if (change === 'revoke') {
        await door.adopt(autonomousPolicy(), { revision: door.revision, revoked: { agents: [], consents: [consent] } })
        await door.adopt(autonomousPolicy(), { revision: door.revision })
        expect((await list(await manager())).at(-1)).toMatchObject({ delivery: 'cancelled', review: null })
      } else {
        await worker.link(2, true)
        await worker.repair()
        expect(await list(await manager())).toEqual([])
      }
      await worker.restart()
      await tick()
    }
    expect(attempts.length).toBe(2)
  } finally { await worker.runtime.dispose() }
}, 30000)

contract(['DIST-004'], 'a separate voluntary reminder on a new invitation requires fresh approval after refusal', async () => {
  const { worker, door, save, refuse, last, send, args, tick, attempts } = await fixture()
  try {
    await door.adopt(heldPolicy())
    await save(true)
    await refuse()
    const pending = await send(args(await last()))
    expect(pending.result.resultType).toBe('input_required')
    await tick()
    expect(attempts.length).toBe(1)
    expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
    await tick()
    expect(await last()).toMatchObject({ delivery: 'accepted', review: null })
    expect(attempts.length).toBe(2)
  } finally { await worker.runtime.dispose() }
}, 30000)
