// Pass the built 0.7.30 directory with its migrations and agent surface.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unstable_splitSqlQuery } from 'wrangler'
import { signedWorker } from '../tests/helpers/signed-worker.ts'
import { workshop } from '../tests/helpers/checkout.ts'

const directory = process.argv[2]
const surface = JSON.parse(await readFile(join(directory, 'agent-surface.json'), 'utf8'))
const requests = []
let token
const worker = await signedWorker(async request => {
  const path = new URL(request.url).pathname
  requests.push(path)
  const id = 'cs_rehearsal'
  if (path.endsWith('/expire')) return Response.json({ id, status: 'expired', payment_status: 'unpaid', livemode: false })
  token = new URL(new URLSearchParams(await request.text()).get('cancel_url')).searchParams.get('payment-key')
  return Response.json({ id, status: 'open', payment_status: 'unpaid', livemode: false,
    url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: Math.floor(Date.now()/1000) + 3600 })
}, 'rer', { directory, surface })
try {
  const { api } = worker
  const { start, base } = await workshop(worker)
  const input = await start()
  await new Promise(resolve => setTimeout(resolve, 5100))
  const order = await api(base + '/responses', input)
  const db = await worker.runtime.getD1Database('DB')
  const sql = await readFile('migrations/core/0089_checkout_attempts.sql', 'utf8')
  await db.batch(unstable_splitSqlQuery(sql).map(query => db.prepare(query)))
  await worker.restart('.')
  assert.equal((await api(base + '/payments/return', { token, outcome: 'cancel' })).state, 'unconfirmed')
  assert.deepEqual(await api(base + '/payments/end', { kind: 'return', token }), { state: 'cancelled' })
  const read = async () => (await api('/api/app/payments')).payments.map(({ responseId, state }) => ({ responseId, state }))
  const ended = [{ responseId: order.responseId, state: 'cancelled' }]
  assert.deepEqual(await read(), ended)
  // Undo with checkout writes stopped. Do not replay a return on the old Worker.
  await worker.restart(directory)
  assert.deepEqual(await read(), ended)
  await worker.restart('.')
  assert.deepEqual(await read(), ended)
  assert.deepEqual((await api(base + '/payments/return', { token, outcome: 'cancel' })).answers, input.answers)
  assert.deepEqual(requests, ['/v1/checkout/sessions', '/v1/checkout/sessions/cs_rehearsal/expire'])
  await api('/api/app/responses/' + order.responseId, undefined, 'DELETE')
  const after = await worker.runtime.getD1Database('DB')
  assert.equal((await after.prepare('SELECT COUNT(*) AS n FROM checkout_attempts').first()).n, 0)
  console.log('Checkout upgrade, same-store undo, return and erasure passed.')
} finally { await worker.runtime.dispose() }
