import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { charge, feb, refund, setup } from './helpers/period-fixture'

contract(['PAY-005'], 'a delegated manager compares only linked orders and loses incomplete or interrupted reads', async () => {
  const { x, worker, door, db, pick, api, r } = await setup()
  try {
    const scope = 'pencil.movements.read', tool = 'pencil.flows.payment_period', period = '2026-02-01'
    const selection = pick(period), args = { selection, compare: 'stripe' }
    const call = async (input: object = args, claims = {}, options = {}) =>
      door.tool(tool, input, { token: await accessToken(door, { scope, ...claims }), ...options })
    const read = async (input = args) => {
      const result = await call(input)
      expect(result.result?.structuredContent?.status).toBe('complete')
      expect(JSON.stringify(result.result)).not.toMatch(/pi_|re_old|ch_|cs_|old_|outside\d|PC-|Please pause|unlinked|supportCode|responseId|@/)
      for (const { ref } of x.starts) expect(JSON.stringify(result.result)).not.toContain(ref)
      return result.result.structuredContent.providerComparison
    }
    const refused = async (input: object = args, claims = {}) => {
      const res = await call(input, claims)
      expect(res.result?.structuredContent).toBeUndefined()
      expect(JSON.stringify(res)).not.toMatch(/recordedNetCents|netCents|pi_old|outside\d|providerCents/)
    }
    const tools = (await door.mcp('tools/list')).result.tools
    expect(tools.find((t: { name: string }) => t.name === tool).inputSchema.properties.compare).toBeDefined()
    await refused(args, { scope: 'pencil.payments.read pencil.orders.read' })
    await refused({ ...args, selection: pick(period, 'live') })
    await refused({ ...args, continuation: 'invalid' })
    await refused({ ...args, selection: { ...selection, revisionId: selection.flowId } })
    expect(x.calls).toEqual([])

    const [a, b] = x.charges
    expect(await read()).toMatchObject({ status: 'matched', capturedCents: 1900, refundedCents: 400, netCents: 1500, differences: [] })
    const many = (make: typeof charge, t: number) => Array.from({ length: 1100 }, (_, i) => make('outside' + i, t))
    x.charges = [...many(charge, feb + 100), a, b]
    x.refunds = [...many(refund, feb + 100), refund('old_2', r.created)]
    const wrong = await read()
    expect(wrong).toMatchObject({ status: 'differences', netCents: 1500 })
    const labels = (report: typeof wrong) => report.differences.map((d: { order: string }) => d.order).sort()
    expect(new Set(labels(wrong)).size).toBe(2)
    expect(wrong.differences).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'refund_differs', recordedCents: 400, providerCents: 0 }),
      expect.objectContaining({ kind: 'refund_differs', recordedCents: 0, providerCents: 400 }),
    ]))
    const owner = await api('/api/app/payments/reconcile', { period })
    expect(owner).toMatchObject({ pencil: 1500, providerNet: 1500, status: 'differences', unlinked: { charges: 1100, refunds: 1100 } })
    x.charges = [a, b]
    x.refunds = [refund('old_2', r.created)]
    expect(await read()).toEqual(wrong)
    const month = await read({ ...args, selection: pick('2026-02') })
    expect(month.netCents).toBe(3400)
    expect(labels(month).filter((id: string) => labels(wrong).includes(id))).toEqual([])

    // A different published revision, marked test and other mode all have
    // provider activity. None can add a difference or change a label.
    const other = '01JG0000000000000000000000'
    await db.batch([
      db.prepare(`INSERT INTO flow_revisions(id,flow_id,number,state,title,is_current,published_at,created_at,updated_at)
        SELECT ?,flow_id,101,state,title,0,published_at,created_at,updated_at FROM flow_revisions WHERE id=?`).bind(other, selection.revisionId),
      db.prepare("UPDATE responses SET revision_id=? WHERE id='old_3'").bind(other),
      db.prepare("UPDATE responses SET is_test=1,notification_eligible=0 WHERE id='old_4'"),
      db.prepare("UPDATE response_payments SET livemode=1 WHERE response_id='old_5'"),
    ])
    x.refunds.push(...[3, 4, 5].map(n => refund('old_' + n, r.created)))
    expect(await read()).toEqual(wrong)
    const separate = await read({ ...args, selection: { ...selection, revisionId: other } })
    expect(separate).toMatchObject({ netCents: -400, differences: [{ recordedCents: 0, providerCents: 400 }] })
    // The whole form is both publications together, still without the marked test and the other mode.
    const { revisionId: _one, ...form } = selection
    const whole = await read({ ...args, selection: form as typeof selection })
    expect([whole.netCents, whole.differences.length]).toEqual([wrong.netCents + separate.netCents, wrong.differences.length + 1])

    // Two kinds of difference on one order share a label.
    x.charges = [a, charge('old_2', r.created)]
    const paired = (await read()).differences.filter((d: { providerCents: number }) => d.providerCents)
    expect(paired).toHaveLength(2)
    expect(paired[0].order).toEqual(paired[1].order)
    await db.prepare("UPDATE response_payments SET payment_intent_id='pi_old_2' WHERE response_id='old_6'").run()
    await refused()
    await db.prepare("UPDATE response_payments SET payment_intent_id='pi_old_6' WHERE response_id='old_6'").run()
    x.refunds = [r]
    x.charges = [...many(charge, feb - 1), { ...a, created: feb - 2 }]
    for (const report of [await read(), await api('/api/app/payments/reconcile', { period })]) {
      expect(report.differences).toMatchObject([{ kind: 'capture_timing', recordedCents: 1900, providerCents: 0 }])
    }
    x.fault = 'fail'
    await refused()
    x.fault = ''
    x.charges = [a, ...many(charge, feb - 1)]
    expect((await read()).status).toBe('matched')
    expect((await api('/api/app/payments/reconcile', { period })).status).toBe('matched')

    // No partial comparison even if all linked items fit before the missing tail.
    x.charges = [a, ...Array.from({ length: 3000 }, (_, i) => charge('outside' + i, feb))]
    await refused()
    const oversized = await door.personRequest('/api/app/payments/reconcile', { method: 'POST', body: JSON.stringify({ period }) })
    expect(oversized.status).toBe(400)
    expect(await oversized.json()).not.toHaveProperty('differences')
    x.charges = [a, ...many(charge, feb + 10).slice(0, 100)]
    for (const fault of ['fail', 'empty', 'stalled', 'repeat', 'missing', 'live']) {
      x.fault = fault
      await refused()
    }
    x.fault = ''
    x.interrupt = async () => { x.charges[1] = { ...x.charges[1], amount: 5000 } }
    await refused()
    x.interrupt = async () => { await api('/api/app/responses/old_1', undefined, 'DELETE') }
    await refused()
    expect(await read()).toMatchObject({ status: 'matched', netCents: 1900, refundedCents: 0 })

    x.calls = []
    await door.adopt(heldPolicy())
    const held = await call()
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    expect(x.calls).toEqual([])
    const replay = (claims = {}) => call(args, claims, { requestState: held.result.requestState })
    expect((await replay()).result.structuredContent.providerComparison.netCents).toBe(1900)
    expect((await replay({ client_id: 'other' })).result?.structuredContent).toBeUndefined()
    const durable = JSON.stringify((await db.prepare('SELECT row,evidence FROM agent_door_audit').all()).results)
      + JSON.stringify((await db.prepare('SELECT result,saved FROM agent_door_approvals').all()).results)
    expect(durable).not.toMatch(/netCents|providerCents|pi_old|recordedNetCents/)
    for (const interrupt of [
      () => door.adopt(autonomousPolicy(), { paused: true }),
      () => door.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [door.consent] } }),
      () => worker.link(2, true),
    ]) {
      await door.adopt(autonomousPolicy())
      door.consent = randomUUID() // the consent withdrawn above stays withdrawn
      x.calls = []
      x.interrupt = async () => { await interrupt() }
      await refused()
      expect(x.calls).toHaveLength(1)
    }
    expect(x.unexpected).toBe(0)
  } finally { await worker.runtime.dispose() }
}, 180_000)
