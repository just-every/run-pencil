import { createHmac, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { paymentAttemptQuery } from '../src/core/features/payments/support'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy, seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'
import { workshop } from './helpers/checkout'

const tool = 'pencil.flows.payment_attempt', scope = 'pencil.orders.read'
const unavailable = { evidence: 'unavailable' }

contract(['PAY-001', 'PAY-005'], 'a buyer can share just one attempt with a currently authorized manager', async () => {
  const returns: string[] = [], outbound: string[] = []
  const worker = await signedWorker(async request => {
    const { origin, pathname } = new URL(request.url)
    outbound.push(pathname)
    if (origin !== 'https://api.stripe.com' || request.method !== 'POST') throw Error('Unexpected network request')
    if (pathname === '/v1/checkout/sessions') {
      const params = new URLSearchParams(await request.text())
      returns.push(new URL(params.get('success_url')!).searchParams.get('payment-key')!)
      const id = 'cs_support_' + returns.length
      if (returns.length === 3) return new Response(null, { status: 502 })
      return Response.json({ id, status: 'open', payment_status: 'unpaid', livemode: false,
        url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
    }
    if (pathname === '/v1/checkout/sessions/cs_support_1/expire') {
      return Response.json({ id: 'cs_support_1', status: 'expired', payment_status: 'unpaid', livemode: false })
    }
    throw Error('Unexpected provider operation')
  })
  try {
    const { api, door } = worker
    const { base, path, start, webhookSecret } = await workshop(worker)
    await api(path + '/notifications', { mode: 'off' }, 'PUT')
    const call = async (supportCode: string, claims = {}, options = {}) =>
      door.tool(tool, { supportCode }, { token: await accessToken(door, { scope, ...claims }), ...options })
    const read = async (supportCode: string) => {
      const answer = await call(supportCode, { client_id: 'rer-business', consent: randomUUID() })
      expect(errorCode(answer)).toBeNull()
      const result = answer.result.structuredContent
      expect(result).toEqual(await api('/api/app/payments/support', { supportCode }))
      return result
    }
    const submit = (input: object) => api(base + '/responses', input)
    const visit = (index: number) => api(base + '/payments/return', { token: returns[index], outcome: 'success' })
    const settle = async (number: number, total = 1800) => {
      const created = seconds()
      const body = JSON.stringify({ id: 'evt_' + randomUUID(), type: 'checkout.session.completed', created,
        livemode: false, data: { object: { id: 'cs_support_' + number, payment_status: 'paid', currency: 'usd',
          payment_intent: 'pi_support_' + number, amount_subtotal: 1900, amount_total: total,
          total_details: { amount_discount: 200, amount_tax: 100 } } } })
      const signature = createHmac('sha256', webhookSecret).update(created + '.' + body).digest('hex')
      const response = await door.request('/api/public/payments/stripe', { method: 'POST', body, headers: {
        'Content-Type': 'application/json', 'Stripe-Signature': 't=' + created + ',v1=' + signature } })
      return (await response.json()).outcome
    }
    const [first, separate, uncertain, missing] = await Promise.all([start(), start(), start(), start()])
    const tools = (await door.mcp('tools/list')).result.tools
    expect(tools.find((entry: { name: string }) => entry.name === tool)).toMatchObject({
      annotations: { readOnlyHint: true, openWorldHint: false }, inputSchema: { required: ['supportCode'] },
      _meta: { 'com.runeditrun/scope': scope, 'com.runeditrun/classes': ['sensitive'] },
    })
    await new Promise(resolve => setTimeout(resolve, 5100))
    const receipt = await submit(first)
    const original = (await visit(0)).supportCode
    expect(original).toMatch(/^PC-[A-F0-9]{32}$/)
    expect(original).toBe(receipt.supportCode)
    expect((await submit(first)).supportCode).toBe(original)
    const second = await submit(separate)
    expect(second.supportCode).not.toBe(original)
    const failure = await door.request(base + '/responses', { method: 'POST', body: JSON.stringify(uncertain),
      headers: { Origin: 'https://forms.example.test', 'Content-Type': 'application/json' } })
    expect(failure.status).toBe(400)
    const lost = (await failure.json()).supportCode
    expect(lost).toBe((await visit(2)).supportCode)
    expect(await read(lost)).toMatchObject({ evidence: 'unresolved', state: 'pending', capturedCents: null })
    const fourth = await submit(missing)
    await worker.restart()
    const db = await worker.runtime.getD1Database('DB')
    const found = await read(original)
    expect(found).toEqual({ evidence: 'unresolved', state: 'pending', environment: 'test', mode: 'one_time',
      quotedCents: 1900, currency: 'usd', capturedCents: null, refundedCents: null, discountCents: null,
      taxCents: null, possibleLateSettlement: false, endedUnpaid: false, replaced: false })
    for (const incorrect of ['pencil.payments.read', 'pencil.flows.read pencil.responses.read pencil.audience.read pencil.submissions.read']) {
      expect((await call(original, { scope: incorrect })).status).toBe(403)
    }
    for (const bad of [original.slice(0, -1), second.responseId, returns[0], receipt.payment.checkoutUrl, 'cs_support_1']) {
      expect(errorCode(await call(bad))).toBe('invalid_arguments')
    }
    const unknown = 'PC-' + '0'.repeat(32)
    expect(await read(unknown)).toEqual(unavailable)
    const raw = async (url: string, data: object) => door.request(url, { method: 'POST', body: JSON.stringify(data),
      headers: { Origin: 'https://forms.example.test', 'Content-Type': 'application/json' } })
    expect((await raw('/api/app/payments/support', { supportCode: original })).status).toBe(401)
    expect((await raw(base + '/payments/return', { token: original, outcome: 'cancel' })).status).toBe(400)
    expect((await raw(base + '/payments/end', { kind: 'return', token: original })).status).toBe(400)
    await db.prepare('DELETE FROM checkout_attempts WHERE response_id=?').bind(fourth.responseId).run()
    expect((await visit(3)).supportCode).toBeUndefined()
    expect(await read(fourth.supportCode)).toEqual(unavailable)
    expect(await settle(2, 1901)).toBe('amount-mismatch')
    expect(await read(second.supportCode)).toMatchObject({ evidence: 'conflicting', capturedCents: null })
    expect(await visit(1)).toEqual({ state: 'unconfirmed', canEnd: false, supportCode: second.supportCode })

    await api(base + '/payments/end', { kind: 'return', token: returns[0] })
    const back = await visit(0)
    expect(back.supportCode).toBe(original)
    expect(await read(original)).toMatchObject({ evidence: 'recorded', state: 'cancelled', endedUnpaid: true })
    const replacement = await submit({ ...first, sessionToken: back.sessionToken, replaceCheckout: back.replaceCheckout })
    expect(replacement.responseId).toBe(receipt.responseId)
    const current = replacement.supportCode
    expect(new Set([current, original, second.supportCode, lost, fourth.supportCode]).size).toBe(5)
    expect(await settle(5)).toBe('applied')
    expect((await visit(4)).supportCode).toBe(current)
    expect(await read(original)).toMatchObject({ state: 'cancelled', replaced: true, capturedCents: null })
    // Old receipts identify only the response. A paid successor cannot clear
    // an ambiguous event or lend its capture to the original attempt.
    await db.prepare(`INSERT INTO payment_events(id,type,response_id,outcome,created_at,received_at)
      VALUES('earlier','checkout.session.completed',?,'unchanged',?,?)`)
      .bind(receipt.responseId, new Date().toISOString(), new Date().toISOString()).run()
    expect(await read(original)).toMatchObject({ evidence: 'unresolved', possibleLateSettlement: true,
      endedUnpaid: false, replaced: true, capturedCents: null })
    expect(await settle(1)).toBe('ignored')
    expect(await read(original)).toMatchObject({ evidence: 'conflicting', endedUnpaid: false, capturedCents: null })
    const paid = { ...found, state: 'paid', evidence: 'recorded', capturedCents: 1800, refundedCents: 0,
      discountCents: 200, taxCents: 100 }
    expect(await read(current)).toEqual(paid)

    // The normal ledger refuses this volume. Seed similar same-form orders in
    // the disposable store, then read both sides of the replacement again.
    for (let batch = 0; batch < 12; batch++) {
      const rows = JSON.stringify(Array.from({ length: 200 }, (_, i) => 'neighbor-' + batch + '-' + i))
      await db.batch([
        db.prepare(`INSERT INTO responses(id,workspace_id,flow_id,revision_id,session_id,session_token_hash,idempotency_key,
          state,released_at,completed_at,created_at,updated_at,notification_eligible)
          SELECT value,workspace_id,flow_id,revision_id,value,value,value,'released',released_at,completed_at,created_at,updated_at,0
          FROM responses r,json_each(?) WHERE r.id=?`).bind(rows, receipt.responseId),
        db.prepare(`INSERT INTO response_payments(response_id,step_id,completion_step_id,provider,livemode,state,attempt,
          amount,currency,lines_json,checkout_session_id,total,state_changed_at,created_at,updated_at)
          SELECT value,step_id,completion_step_id,'stripe',0,'paid',1,1900,'usd','[]','cs_'||value,1900,state_changed_at,created_at,updated_at
          FROM response_payments,json_each(?) WHERE response_id=?`).bind(rows, receipt.responseId),
        db.prepare(`INSERT INTO checkout_attempts(response_id,attempt,livemode,session_id,support_code,quoted_amount,offer_mode)
          SELECT value,1,0,'cs_'||value,'PC-'||hex(randomblob(16)),1900,'one_time' FROM json_each(?)`).bind(rows),
      ])
    }
    expect((await door.personRequest('/api/app/payments')).status).toBe(400)
    expect(await read(current)).toEqual(paid)
    expect(await read(original)).toMatchObject({ evidence: 'conflicting', capturedCents: null })
    const owner = await db.prepare('SELECT id, workspace_id FROM operators WHERE is_setup_operator=1').first()
    for (const code of [original, current, unknown]) {
      const lookup = await paymentAttemptQuery(db, owner.workspace_id, owner.id, code).all()
      expect(lookup.meta.rows_read).toBeLessThan(24)
      expect(lookup.results).toHaveLength(1)
    }
    expect((await paymentAttemptQuery(db, 'another-workspace', owner.id, current).all()).results).toEqual([])
    await db.prepare("UPDATE responses SET is_test=1,notification_eligible=0 WHERE id=?").bind(receipt.responseId).run()
    expect(await read(current)).toEqual(unavailable)
    await db.prepare("UPDATE responses SET is_test=0 WHERE id=?").bind(receipt.responseId).run()

    await door.adopt(heldPolicy())
    const held = await call(current)
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const resume = { requestState: held.result.requestState }
    const again = async (claims = {}) => (await call(current, claims, resume)).result
    expect((await again()).structuredContent).toEqual(paid)
    // The bearer that asked is short-lived: the next one has its own consent and still collects.
    expect((await again({ consent: randomUUID() })).structuredContent).toEqual(paid)
    for (const change of [{ act: { sub: door.agentId, name: 'Reader', specialist: 'other' } },
      { client_id: 'other' }, { scope: 'pencil.payments.read' }]) {
      expect((await again(change))?.structuredContent).toBeUndefined()
    }
    expect((await call(original, {}, resume)).result?.structuredContent).toBeUndefined()
    await db.prepare("UPDATE response_payments SET state='partially_refunded',refunded_amount=200,method_last4='6789' WHERE response_id=?").bind(receipt.responseId).run()
    expect((await again()).structuredContent).toEqual({ ...paid, state: 'partially_refunded', refundedCents: 200 })
    await db.prepare('UPDATE response_payments SET total=NULL WHERE response_id=?').bind(receipt.responseId).run()
    expect((await again()).structuredContent.capturedCents).toBeNull()
    const audit = await db.prepare('SELECT row,evidence FROM agent_door_audit WHERE json_extract(row,\'$.tool\')=?').bind(tool).all()
    expect(audit.results.length).toBeGreaterThan(5)
    expect(JSON.stringify(audit.results)).not.toMatch(/PC-[A-F0-9]{32}|cs_support|pi_support|Please pause|capturedCents/)
    expect((await db.prepare("SELECT count(*) n FROM agent_door_approvals WHERE result LIKE '%capturedCents%'").first()).n).toBe(0)
    // The broad payment export retains its own columns and never adds codes.
    const csv = await door.personRequest('/api/app/payments?state=partially_refunded&format=csv')
    expect(csv.ok).toBe(true)
    expect(await csv.text()).not.toContain(current)
    await api('/api/app/responses/' + receipt.responseId, undefined, 'DELETE')
    expect((await again()).structuredContent).toEqual(unavailable)
    expect((await db.prepare("SELECT count(*) n FROM agent_door_approvals WHERE instr(saved,?)>0").bind(current).first()).n).toBe(0)
    await door.adopt(autonomousPolicy())
    expect((await again()).structuredContent).toBeUndefined()
    expect(await read(current)).toEqual(unavailable)
    await door.adopt(autonomousPolicy(), { paused: true })
    expect(errorCode(await call(lost))).toBe('agents_paused')
    await door.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [door.consent] } })
    expect((await call(lost)).status).toBe(401)
    expect((await again({ consent: randomUUID() }))?.structuredContent).toBeUndefined()
    await door.adopt(heldPolicy())
    const managed = { client_id: 'rer-business', consent: randomUUID() }
    const pending = await call(lost, managed)
    expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
    const renewed = () => call(lost, { ...managed, consent: randomUUID() }, { requestState: pending.result.requestState })
    expect((await renewed()).result.structuredContent).toMatchObject({ evidence: 'unresolved' })
    await worker.link(2, true)
    expect((await renewed()).result?.structuredContent).toBeUndefined()
    expect((await call(lost, managed)).result?.structuredContent).toBeUndefined()
    expect((await api('/api/app/payments/support', { supportCode: lost })).evidence).toBe('unresolved')
    await worker.repair()
    expect((await renewed()).result?.structuredContent).toBeUndefined()
    await door.adopt(heldPolicy())
    const fresh = await call(lost, managed)
    expect((await door.decideApproval(fresh)).body.approval.state).toBe('executed')
    const resumeFresh = () => call(lost, managed, { requestState: fresh.result.requestState })
    expect((await resumeFresh()).result.structuredContent).toMatchObject({ evidence: 'unresolved' })
    // An active local member with the same email is no longer the native owner.
    await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES('other-owner','other@example.test','Other','owner','active',0)`).run()
    await db.prepare("UPDATE oa_operators SET role='member' WHERE email=?").bind(worker.email).run()
    expect((await resumeFresh()).status).toBe(401)
    const denied = await door.personRequest('/api/app/payments/support', { method: 'POST', body: JSON.stringify({ supportCode: lost }) })
    // The native role-version trigger invalidates the existing session.
    expect(denied.status).toBe(401)
    expect(await denied.text()).not.toMatch(/pending|1900|supportCode/)
    await db.prepare("UPDATE oa_operators SET role='owner' WHERE email=?").bind(worker.email).run()
    expect((await resumeFresh()).result?.structuredContent).toBeUndefined()
    expect(outbound).toEqual([...Array(4).fill('/v1/checkout/sessions'), '/v1/checkout/sessions/cs_support_1/expire', '/v1/checkout/sessions'])
  } finally { await worker.runtime.dispose() }
}, 120_000)
