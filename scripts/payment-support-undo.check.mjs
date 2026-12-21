// Pass the predecessor's dist, migrations/core and agent-surface.json directory.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unstable_splitSqlQuery } from 'wrangler'
import { signedWorker } from '../tests/helpers/signed-worker.ts'
import { workshop } from '../tests/helpers/checkout.ts'
import { accessToken, seconds } from '../src/base/agent-door/conformance/crypto.mjs'

const directory = process.argv[2]
const surface = JSON.parse(await readFile(join(directory, 'agent-surface.json'), 'utf8'))
const returns = [], outbound = []
const worker = await signedWorker(async request => {
  const { origin, pathname } = new URL(request.url)
  outbound.push(pathname)
  assert.equal(origin, 'https://api.stripe.com')
  assert.equal(request.method, 'POST')
  if (pathname === '/v1/checkout/sessions/cs_previous_1/expire') {
    return Response.json({ id: 'cs_previous_1', status: 'expired', payment_status: 'unpaid', livemode: false })
  }
  assert.equal(pathname, '/v1/checkout/sessions')
  returns.push(new URL(new URLSearchParams(await request.text()).get('cancel_url')).searchParams.get('payment-key'))
  const id = 'cs_previous_' + returns.length
  return Response.json({ id, status: 'open', payment_status: 'unpaid', livemode: false,
    url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
}, 'rer', { directory, surface })
try {
  const { api, door } = worker
  const { start, base, path, webhookSecret } = await workshop(worker)
  await api(path + '/notifications', { mode: 'off' }, 'PUT')
  const first = await start(), missing = await start()
  await new Promise(resolve => setTimeout(resolve, 5100))
  const order = await api(base + '/responses', first)
  const orphan = await api(base + '/responses', missing)
  assert.equal(order.supportCode, undefined)
  await api(base + '/payments/end', { kind: 'return', token: returns[0] })
  const db = await worker.runtime.getD1Database('DB')
  // Rehearse an older receipt that predates cancellation-aware settlement.
  // The predecessor at this handoff already handles new late captures.
  const created = seconds(), stamp = new Date(created * 1000).toISOString()
  const id = 'evt_earlier', type = 'checkout.session.completed'
  await db.prepare("INSERT INTO payment_events(id,type,response_id,outcome,created_at,received_at) VALUES(?,?,?,'unchanged',?,?)")
    .bind(id, type, order.responseId, stamp, stamp).run()
  await db.prepare('DELETE FROM checkout_attempts WHERE response_id=?').bind(orphan.responseId).run()
  const sql = await readFile('migrations/core/0091_payment_support.sql', 'utf8')
  await db.batch(unstable_splitSqlQuery(sql).map(query => db.prepare(query)))
  await worker.restart('.')
  const back = index => api(base + '/payments/return', { token: returns[index], outcome: 'cancel' })
  assert.equal((await back(1)).supportCode, undefined)
  const { supportCode, state, canEnd } = await back(0)
  assert.match(supportCode, /^PC-[A-F0-9]{32}$/)
  assert.equal(state, 'unconfirmed')
  assert.equal(canEnd, false)
  const read = async () => (await door.tool('pencil.flows.payment_attempt', { supportCode },
    { token: await accessToken(door, { scope: 'pencil.orders.read' }) })).result.structuredContent
  assert.equal((await read()).evidence, 'unresolved')
  assert.equal((await read()).possibleLateSettlement, true)
  const deliver = async () => {
    const body = JSON.stringify({ id, type, created, livemode: false, data: { object: {
      id: 'cs_previous_1', payment_status: 'paid', payment_intent: 'pi_earlier',
      amount_subtotal: 1900, amount_total: 1900, currency: 'usd',
    } } })
    const now = seconds()
    const signature = createHmac('sha256', webhookSecret).update(now + '.' + body).digest('hex')
    const response = await door.request('/api/public/payments/stripe', { method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + now + ',v1=' + signature } })
    return (await response.json()).outcome
  }
  assert.equal(await deliver(), 'applied')
  assert.equal(await deliver(), 'duplicate')
  const settled = await read()
  assert.equal(settled.evidence, 'recorded')
  assert.equal(settled.capturedCents, 1900)
  assert.equal((await back(0)).supportCode, supportCode)
  await worker.restart(directory)
  assert.equal((await api('/api/app/payments')).payments.find(row => row.responseId === order.responseId).state, 'paid')
  assert.equal((await door.mcp('tools/list')).result.tools.some(item => item.name === 'pencil.flows.payment_attempt'), false)
  await worker.restart('.')
  assert.deepEqual(await read(), settled)
  assert.equal((await back(0)).supportCode, supportCode)
  const after = await worker.runtime.getD1Database('DB')
  assert.equal((await after.prepare('SELECT count(*) n FROM payment_movements WHERE response_id=?').bind(order.responseId).first()).n, 1)
  await api('/api/app/responses/' + order.responseId, undefined, 'DELETE')
  assert.deepEqual(await read(), { evidence: 'unavailable' })
  assert.deepEqual(outbound, ['/v1/checkout/sessions', '/v1/checkout/sessions', '/v1/checkout/sessions/cs_previous_1/expire'])
  console.log('Payment support upgrade, verified late redelivery, undo, forward return and erasure passed.')
} finally { await worker.runtime.dispose() }
