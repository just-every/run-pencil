import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { charge, day, feb, setup, postEvent, refund } from './helpers/period-fixture'

const tool = 'pencil.flows.payment_period', scope = 'pencil.movements.read'
type Selection = { flowId: string; revisionId: string; period: string; mode: 'test' | 'live' }
const same = ({ observedAt: _at, rows: _rows, ...rest }: Record<string, unknown>) => rest

contract(['PAY-001', 'PAY-005'], 'a scoped manager reads recorded money for a UTC day or month after a long history', async () => {
  const { x, worker, db, api, door, pick, r, webhookSecret, flow } = await setup()
  try {
    const call = async (args: object, claims = {}, options = {}) => door.tool(tool, args, { token: await accessToken(door, { scope, ...claims }), ...options })
    const signed = async (selection: Omit<Selection, 'revisionId'>, claims = {}) => {
      let answer = await call({ selection }, claims), parts = 1
      while (answer.result?.structuredContent?.status === 'partial') {
        answer = await call({ selection, continuation: answer.result.structuredContent.next }, claims)
        parts++
      }
      expect(errorCode(answer)).toBeNull()
      return { ...answer.result.structuredContent, parts }
    }
    const native = async (selection: Omit<Selection, 'revisionId'>) => {
      let page = await api('/api/app/payments/period', { selection }), rows = [...page.rows]
      while (page.status === 'partial') { page = await api('/api/app/payments/period', { selection, continuation: page.next }); rows.push(...page.rows) }
      return { ...page, rows }
    }
    const both = async (selection: Selection) => {
      const [agent, operator] = [await signed(selection), await native(selection)]
      const { parts, ...result } = agent
      expect(same(operator)).toEqual(same(result))
      expect(operator.rows.reduce((sum: number, row: { cents: number; mode: string }) => sum + (row.mode === selection.mode ? row.cents : 0), 0)).toBe(result.recordedNetCents)
      return { ...result, parts, rows: operator.rows }
    }

    const tools = (await door.mcp('tools/list')).result.tools
    expect(tools.find((entry: { name: string }) => entry.name === tool)).toMatchObject({
      annotations: { readOnlyHint: true }, inputSchema: { required: ['selection'] },
      _meta: { 'com.runeditrun/scope': scope, 'com.runeditrun/classes': ['sensitive'] } })
    // The control day: one capture and a refund of an order from 2025.
    const control = await both(pick('2026-02-01'))
    expect(control).toMatchObject({ status: 'complete', simulated: true, captures: { count: 1, cents: 1900 },
      refunds: { count: 1, cents: 400, orderBeforePeriod: { count: 1, cents: 400 } }, refundReversals: { count: 0, cents: 0 },
      recordedNetCents: 1500, lastChangeDated: 0, providerComparison: 'not_checked', parts: 1,
      window: { start: '2026-02-01T00:00:00.000Z', end: '2026-02-02T00:00:00.000Z', timezone: 'UTC' } })
    expect(control.rows.map((row: { category: string }) => row.category)).toEqual(['capture', 'refund'])
    expect(JSON.stringify(control)).not.toMatch(/old_1|pi_|ch_|re_|cs_|evt_|Please pause/)
    expect((await both(pick('2026-02'))).recordedNetCents).toBe(3400)
    expect((await both(pick('2026-02-01', 'live'))).recordedNetCents).toBe(0)
    const old = await both(pick('2025-01'))
    expect(old).toMatchObject({ parts: 2, captures: { count: 300, cents: 570000 }, lastChangeDated: 1, recordedNetCents: 570000 })
    expect(old.rows).toHaveLength(300)

    // A movement or eligibility change inside the window ends a continuation.
    const first = (await call({ selection: pick('2025-01') })).result.structuredContent
    expect(first).toEqual({ status: 'partial', selection: pick('2025-01'), window: expect.any(Object), next: expect.any(String) })
    const resume = (selection = pick('2025-01'), claims = {}) => call({ selection, continuation: first.next }, claims)
    expect(errorCode(await resume(pick('2025-01', 'live')))).toBe('VALIDATION_ERROR')
    expect(errorCode(await resume(undefined, { consent: randomUUID() }))).toBe('VALIDATION_ERROR')
    expect(errorCode(await call({ selection: pick('2025-01'), continuation: first.next.slice(0, -2) + 'AA' }))).toBe('VALIDATION_ERROR')
    const nativeFirst = await api('/api/app/payments/period', { selection: pick('2025-01') })
    expect(errorCode(await call({ selection: pick('2025-01'), continuation: nativeFirst.next }))).toBe('VALIDATION_ERROR')
    await db.prepare("UPDATE responses SET is_test=1, notification_eligible=0 WHERE id='old_7'").run()
    const changed = await resume()
    expect(errorCode(changed)).toBe('VALIDATION_ERROR')
    expect(JSON.stringify(changed)).not.toMatch(/old_7|570000|capture/)
    const unmarked = await both(pick('2025-01'))
    expect(unmarked).toMatchObject({ captures: { count: 299 }, excludedMovements: 1 })
    const again = (await call({ selection: pick('2025-01') })).result.structuredContent
    await db.prepare("INSERT INTO payment_movements(id,response_id,amount,occurred_at) VALUES('late-correction','old_9',-100,'2025-01-31T23:00:00.000Z')").run()
    expect(errorCode(await call({ selection: pick('2025-01'), continuation: again.next }))).toBe('VALIDATION_ERROR')
    // An unrelated publication day does not end it.
    const later = (await call({ selection: pick('2025-01') })).result.structuredContent
    await db.prepare("INSERT INTO payment_movements(id,response_id,amount,occurred_at) VALUES('other-day','old_9',-100,'2025-03-01T00:00:00.000Z')").run()
    expect((await call({ selection: pick('2025-01'), continuation: later.next })).result.structuredContent.status).toBe('complete')
    await db.prepare("UPDATE response_payments SET livemode=1 WHERE response_id='old_3'").run()
    expect(await both(pick('2025-01', 'live'))).toMatchObject({ captures: { count: 1, cents: 1900 }, simulated: false, excludedMovements: 1 })
    // Held for review, its money leaves the total and is named beside it, in its own mode only.
    await db.prepare("UPDATE responses SET state='quarantined' WHERE id='old_3'").run()
    expect(await both(pick('2025-01', 'live'))).toMatchObject({ captures: { count: 0, cents: 0 }, recordedNetCents: 0, underReview: { count: 1, cents: 1900 } })
    expect(await both(pick('2025-01'))).toMatchObject({ underReview: { count: 0, cents: 0 } })
    await db.prepare("UPDATE responses SET state='released' WHERE id='old_3'").run()
    await db.prepare("DELETE FROM response_payments WHERE response_id='old_4'").run()
    expect(await both(pick('2025-01'))).toMatchObject({ captures: { count: 297 }, unattributed: { count: 1, cents: 1900 },
      refunds: { count: 1, cents: 100, orderBeforePeriod: { count: 0, cents: 0 } }, recordedNetCents: 297 * 1900 - 100 })

    // Changing a form publishes another version. One read still gives the form's whole month, and a sale in any version ends its continuation.
    const { revisionId: published, ...form } = pick('2025-01'), other = '01JG0000000000000000000000'
    const single = await signed(pick('2025-01')), open = (await call({ selection: form })).result.structuredContent
    expect(open).toMatchObject({ status: 'partial', selection: form })
    await db.batch([
      db.prepare(`INSERT INTO flow_revisions(id,flow_id,number,state,title,is_current,published_at,created_at,updated_at)
        SELECT ?,flow_id,101,state,title,0,published_at,created_at,updated_at FROM flow_revisions WHERE id=?`).bind(other, published),
      db.prepare("UPDATE responses SET revision_id=? WHERE id='old_10'").bind(other),
    ])
    expect(errorCode(await call({ selection: form, continuation: open.next }))).toBe('VALIDATION_ERROR')
    expect(await signed(pick('2025-01'))).toMatchObject({ captures: { count: single.captures.count - 1 } })
    expect(await signed(form)).toMatchObject({ selection: form, captures: single.captures, refunds: single.refunds, recordedNetCents: single.recordedNetCents })
    // The owner's own Payments page reads the same whole month.
    expect(await native(form)).toMatchObject({ selection: form, captures: single.captures, refunds: single.refunds, recordedNetCents: single.recordedNetCents })
    expect(errorCode(await call({ selection: { ...form, flowId: published } }))).toBe('NOT_FOUND')

    // Selection and grant refusals say nothing about money.
    for (const incorrect of ['pencil.payments.read', 'pencil.orders.read', 'pencil.flows.read pencil.responses.read']) {
      const denied = await call({ selection: pick('2026-02-01') }, { scope: incorrect })
      expect(denied.status).toBe(403)
      expect(JSON.stringify(denied)).not.toMatch(/1500|1900/)
    }
    expect(errorCode(await call({ selection: { ...pick('2026-02-01'), revisionId: flow.id } }))).toBe('NOT_FOUND')
    for (const bad of [{ selection: pick('2026-02-30') }, { selection: pick('2026-02-01T00') }, { selection: { ...pick('2026-02'), extra: 1 } }, { ...pick('2026-02') }]) {
      expect(errorCode(await call(bad))).toBe('invalid_arguments')
    }
    expect((await door.request('/api/app/payments/period', { method: 'POST', body: JSON.stringify({ selection: pick('2026-02') }),
      headers: { Origin: 'https://forms.example.test', 'Content-Type': 'application/json' } })).status).toBe(401)

    // A held read keeps only an acknowledgement until the approved replay.
    await door.adopt(heldPolicy())
    const held = await call({ selection: pick('2026-02-01') })
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const replay = async (claims = {}) => (await call({ selection: pick('2026-02-01') }, claims, { requestState: held.result.requestState })).result
    expect(same((await replay()).structuredContent)).toEqual(same({ ...control, rows: undefined, parts: undefined, next: null }) as object)
    // The bearer that asked is short-lived: the next one has its own consent and still collects. Another client or less scope does not.
    expect((await replay({ consent: randomUUID() })).structuredContent.status).toBe('complete')
    for (const change of [{ client_id: 'other' }, { scope: 'pencil.payments.read' }]) {
      expect((await replay(change))?.structuredContent).toBeUndefined()
    }
    const stored = JSON.stringify((await db.prepare('SELECT row,evidence FROM agent_door_audit').all()).results)
      + JSON.stringify((await db.prepare('SELECT result,saved FROM agent_door_approvals').all()).results)
    expect(stored).not.toMatch(/recordedNetCents|orderBeforePeriod|captures/)
    await door.adopt(autonomousPolicy(), { paused: true })
    expect(errorCode(await call({ selection: pick('2026-02-01') }))).toBe('agents_paused')
    await door.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [door.consent] } })
    expect((await call({ selection: pick('2026-02-01') })).status).toBe(401)
    // Withdrawing the consent that asked also ends what a newer token could collect.
    expect((await replay({ consent: randomUUID() }))?.structuredContent).toBeUndefined()
    expect((await native(pick('2026-02-01'))).recordedNetCents).toBe(1500)

    // A refund that later fails is a reversal on its own day, never a sale.
    const failed = { ...r, status: 'failed' }
    x.refunds = [failed]
    await postEvent(door, webhookSecret, 'refund.failed', feb + 4 * day, failed)
    expect(await native(pick('2026-02-05'))).toMatchObject({ refundReversals: { count: 1, cents: 400 }, captures: { count: 0 }, recordedNetCents: 400 })
    expect((await native(pick('2026-02-01'))).refunds.cents).toBe(400)
    // Erasure removes the order's movements from every period.
    await api('/api/app/responses/old_1', undefined, 'DELETE')
    expect(await native(pick('2026-02-01'))).toMatchObject({ refunds: { count: 0, cents: 0 }, recordedNetCents: 1900 })
    expect(x.unexpected).toBe(0)
    expect(x.calls).toEqual([])
  } finally { await worker.runtime.dispose() }
}, 180_000)

contract(['PAY-005'], 'the owner comparison checks each linked payment and refuses incomplete provider pages', async () => {
  const { x, worker, door } = await setup()
  try {
    const [a, b] = x.charges, [r] = x.refunds
    const compare = async (period: string, charges: typeof x.charges, refunds: typeof x.refunds, fault = '') => {
      Object.assign(x, { charges, refunds, fault, calls: [] })
      const response = await door.personRequest('/api/app/payments/reconcile', { method: 'POST', body: JSON.stringify({ period }) })
      return { status: response.status, body: await response.json() }
    }
    const differences = async (...args: Parameters<typeof compare>) => {
      const { status, body } = await compare(...args)
      expect(status).toBe(200)
      return body.differences.map((d: { kind: string; paymentIntentId: string | null; recordedCents: number; providerCents: number }) =>
        [d.kind, d.paymentIntentId, d.recordedCents, d.providerCents])
    }
    const d = '2026-02-01'
    const { body: control } = await compare(d, [a, b], [r])
    expect(control).toMatchObject({ status: 'matched', mode: 'test', coverage: 'linked_subset', pencil: 1500, providerPaid: 1900,
      providerRefunded: 400, providerNet: 1500, mismatch: false, differences: [], unlinked: { charges: 0, refunds: 0 } })
    expect((await compare('2026-02', [a, b], [r])).body).toMatchObject({ status: 'matched', pencil: 3400, providerNet: 3400 })
    expect(await differences(d, [], [r])).toEqual([['capture_not_at_provider', 'pi_0', 1900, 0]])
    expect(await differences('2026-02-04', [], [refund('old_2', feb + 3 * day)])).toEqual([['refund_differs', 'pi_old_2', 0, 400]])
    // Equal gross, refunds and net can describe different orders.
    const wrong = await compare(d, [a], [refund('old_2', r.created)])
    expect(wrong.body).toMatchObject({ pencil: 1500, providerNet: 1500, status: 'differences', mismatch: true })
    expect(wrong.body.differences.map((item: { paymentIntentId: string }) => item.paymentIntentId).sort()).toEqual(['pi_old_1', 'pi_old_2'])
    expect(await differences('2026-02-04', [charge('old_2', feb + 3 * day)], [{ ...refund('old_2', feb + 3 * day + 60), amount: 1900 }]))
      .toEqual([['charge_not_recorded', 'pi_old_2', 0, 1900], ['refund_differs', 'pi_old_2', 0, 1900]])
    expect(await differences(d, [{ ...a, created: feb - 1 }], [r])).toEqual([['capture_timing', 'pi_0', 1900, 0]])
    expect(await differences(d, [{ ...a, currency: 'eur' }], [r])).toEqual([['charge_incompatible', 'pi_0', 1900, 0]])
    expect(await differences(d, [{ ...a, captured: false, amount_captured: 0 }], [r])).toEqual([['charge_incompatible', 'pi_0', 1900, 0]])
    // Unlinked account activity is counted and kept private.
    const many = (fn: typeof charge) => Array.from({ length: 100 }, (_, i) => fn('outside_' + i, feb + 500 + i))
    const cs = [...many(charge), a], rs = [...many(refund), r]
    const busy = await compare(d, cs, rs)
    expect(busy.body).toMatchObject({ status: 'matched', unlinked: { charges: 100, refunds: 100 }, providerNet: 1500 })
    expect(JSON.stringify(busy.body)).not.toContain('outside_')
    expect(x.calls.map(c => c.kind[0] + c.pos)).toEqual(['c0', 'c100', 'r0', 'r100', 'c0', 'c100', 'r0', 'r100'])
    // Any incomplete, repeated, malformed or wrong-mode page yields no totals.
    for (const fault of ['fail', 'stalled', 'repeat', 'missing', 'live']) {
      const { status, body } = await compare(d, cs, rs, fault)
      expect([fault, status, body.pencil, body.differences]).toEqual([fault, 400, undefined, undefined])
      expect(body.message).toMatch(/could not be read completely/)
    }
    expect((await compare('2026-02-30', cs, rs)).status).toBe(400)
    expect(x.unexpected).toBe(0)
  } finally { await worker.runtime.dispose() }
}, 180_000)
