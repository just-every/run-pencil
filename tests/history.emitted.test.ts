import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'

contract(['FLOW-001', 'FLOW-010', 'FLOW-018', 'PAY-001'], 'published prices and dated form admission survive reopening, replacement and restart', async () => {
  let outbound = 0
  const worker = await signedWorker(async () => { outbound++; throw new Error('Unexpected network request') })
  const { door, api } = worker
  try {
    const tool = (verb: string, args: object, token?: string) => door.tool('pencil.flows.' + verb, args, { token })
    const call = async (verb: string, args: object, token?: string) => {
      const reply = await tool(verb, args, token)
      expect(errorCode(reply), verb).toBeNull()
      return reply.result.structuredContent
    }
    const { id: flowId } = await call('create', { title: 'Workshop', slug: 'pass', idempotency_key: randomUUID() })
    const reader = await accessToken(door, { scope: 'pencil.flows.read' })
    const history = (at?: string) => call('history', { flowId, at }, reader)
    expect(await history()).toMatchObject({ publication: null, publications: [], admission: { state: 'unknown' } })
    const tools = (await door.mcp('tools/list')).result.tools
    const [terms, offer, end] = tools.find((t: any) => t.name === 'pencil.flows.add_step').inputSchema.properties.step.examples
    const draft = () => call('read', { flowId })
    const guard = async () => {
      const v = (await draft()).flow.draftVersion
      return { flowId, expectedVersion: v, expected_revision: v, idempotency_key: randomUUID() }
    }
    const lifecycle = async (verb: string) => {
      const { draftVersion, status } = (await draft()).flow
      return call(verb, { flowId, expected_revision: draftVersion + ':' + status, idempotency_key: randomUUID() })
    }
    for (const step of [terms, offer, end]) await call('add_step', { ...await guard(), step })
    const first = (await call('publish', await guard())).revision.id
    const initial = await history()
    expect(initial).toMatchObject({ publication: { revisionId: first, offers: [{ fixedSubtotalCents: 1900 }] },
      admission: { state: 'open', reason: 'published' }, changes: [{ reason: 'published' }] })
    const stepId = initial.publication.offers[0].stepId
    const start = () => door.request('/api/public/flows/pass/sessions', { method: 'POST',
      headers: { Origin: door.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceClass: 'desktop', source: 'direct' }) })
    expect((await start()).status).toBe(201)
    await lifecycle('close')
    const closed = await history()
    expect((await start()).status).toBe(409)
    await lifecycle('reopen')
    expect((await start()).status).toBe(201)
    const payment = offer.questionSettings.payment
    await call('update_step', { ...await guard(), stepId, prompt: 'Private draft', required: false,
      questionSettings: { payment: { ...payment, products: [{ ...payment.products[0], unitAmount: 2500 }], minimum: 2500, maximum: 2500 } } })
    const reopened = await history()
    expect(reopened.publication).toEqual(initial.publication)
    expect(reopened.changes.map((item: any) => item.reason)).toEqual(['reopened', 'manual', 'published'])
    expect((await tool('payment_outcomes', { flowId, revisionId: first }, reader)).status).toBe(403)
    const deadlineAt = new Date(Date.now() + 1500).toISOString()
    const second = (await call('publish', { ...await guard(), deadlineAt })).revision.id
    await worker.restart()
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(deadlineAt) - Date.now() + 50)))
    const expired = await history()
    expect(expired).toMatchObject({ storedStatus: 'open', publication: { revisionId: second, offers: [{ stepId, fixedSubtotalCents: 2500 }] },
      admission: { state: 'closed', reason: 'deadline', effectiveAt: deadlineAt }, publications: [{ revisionId: second }, { revisionId: first }] })
    expect((await history()).storedStatus).toBe('open')
    expect(await history(closed.at)).toMatchObject({ publication: { revisionId: first, supersededAt: expired.publication.publishedAt },
      admission: { state: 'closed', reason: 'manual' } })
    expect((await history(reopened.at)).admission).toMatchObject({ state: 'open', reason: 'reopened' })
    expect((await history(deadlineAt)).admission).toEqual(expired.admission)
    expect((await start()).status).toBe(409)
    await lifecycle('archive')
    expect(await history()).toMatchObject({ storedStatus: 'archived', admission: { state: 'closed', reason: 'archive' } })
    await api('/api/app/flows/' + flowId + '/restore', {})
    expect((await history()).changes.slice(0, 2)).toMatchObject([{ reason: 'restored' }, { reason: 'archive' }])
    expect((await tool('history', { flowId }, await accessToken(door, { scope: 'pencil.audience.read' }))).status).toBe(403)
    await door.adopt(autonomousPolicy(), { revision: door.revision, revoked: { agents: [], consents: [door.consent] } })
    expect((await tool('history', { flowId }, reader)).status).toBe(401)
    expect(outbound).toBe(0)
    expect(door.points.every(point => point.ok)).toBe(true)
  } finally { await worker.runtime.dispose() }
}, 30000)
