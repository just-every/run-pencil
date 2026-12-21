// Pass the predecessor's dist, migrations/core and agent-surface.json directory.
// One populated store: upgrade to 0092, read a period, return to the predecessor,
// write there, then come forward again. Fictional data, intercepted network only.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unstable_splitSqlQuery } from 'wrangler'
import { signedWorker } from '../tests/helpers/signed-worker.ts'
import { workshop } from '../tests/helpers/checkout.ts'
import { charge, history, network, postEvent, refund } from '../tests/helpers/period-fixture.ts'
import { accessToken } from '../src/base/agent-door/conformance/crypto.mjs'

const directory = process.argv[2]
const surface = JSON.parse(await readFile(join(directory, 'agent-surface.json'), 'utf8'))
const x = network(), tool = 'pencil.flows.payment_period'
const worker = await signedWorker(x.handler, 'rer', { directory, surface })
try {
  const { api, door } = worker
  const { base, path, start, webhookSecret } = await workshop(worker)
  await api(path + '/notifications', { mode: 'off' }, 'PUT')
  const { flow } = await api(path + '/draft')
  const order = await start()
  await new Promise(resolve => setTimeout(resolve, 5100))
  await api(base + '/responses', order)
  const { id, ref } = x.starts[0], now = Math.floor(Date.now() / 1000), c = charge(0, now)
  await postEvent(door, webhookSecret, 'checkout.session.completed', c.created, { id, client_reference_id: ref,
    metadata: { pencil_response: ref, pencil_attempt: '1' }, payment_status: 'paid', currency: 'usd',
    payment_intent: c.payment_intent, amount_subtotal: c.amount, amount_total: c.amount })
  // A restart replaces runtime stubs, so take the store afresh each time.
  const store = () => worker.runtime.getD1Database('DB')
  const db = await store()
  // An older history recorded before the upgrade, more than one read part.
  await history(db, ref, 300)
  const day = new Date(now * 1000).toISOString().slice(0, 10)
  const selection = (period, mode = 'test') => ({ flowId: flow.id, revisionId: flow.currentPublishedRevisionId, period, mode })
  const call = async args => door.tool(tool, args, { token: await accessToken(door, { scope: 'pencil.movements.read' }) })
  const read = async sel => {
    let page = (await call({ selection: sel })).result.structuredContent
    while (page.status === 'partial') page = (await call({ selection: sel, continuation: page.next })).result.structuredContent
    return page
  }

  const sql = await readFile('migrations/core/0092_payment_period.sql', 'utf8')
  await db.batch(unstable_splitSqlQuery(sql).map(query => db.prepare(query)))
  await worker.restart('.')
  assert.equal((await (await store()).prepare('SELECT count(*) n FROM payment_period_changes').first()).n, 0)
  const today = await read(selection(day))
  assert.deepEqual([today.status, today.captures, today.recordedNetCents], ['complete', { count: 1, cents: 1900 }, 1900])
  const old = await read(selection('2025-01'))
  assert.deepEqual([old.captures, old.recordedNetCents], [{ count: 300, cents: 570000 }, 570000])
  const held = (await call({ selection: selection('2025-01') })).result.structuredContent
  assert.equal(held.status, 'partial')

  // Undo: the predecessor runs on the migrated store. Its writes still mark changes.
  await worker.restart(directory)
  assert.equal((await door.mcp('tools/list')).result.tools.some(item => item.name === tool), false)
  const r = refund('old_1', now)
  x.refunds.push(r)
  await postEvent(door, webhookSecret, 'refund.created', r.created, r)
  await api('/api/app/responses/old_2', undefined, 'DELETE')
  assert.equal((await api('/api/app/payments')).payments.some(row => row.responseId === 'old_2'), false)
  assert.ok((await (await store()).prepare("SELECT count(*) n FROM payment_period_changes WHERE day IN ('2025-01-01',?)").bind(day).first()).n >= 2)

  // Forward again: a continuation sealed before the undo is refused, fresh reads see both writes.
  await worker.restart('.')
  const resumed = await call({ selection: selection('2025-01'), continuation: held.next })
  assert.equal(resumed.result?.structuredContent, undefined)
  assert.match(JSON.stringify(resumed), /continuation expired/)
  const after = await read(selection('2025-01'))
  assert.deepEqual([after.captures, after.recordedNetCents], [{ count: 299, cents: 568100 }, 568100])
  const later = await read(selection(day))
  assert.deepEqual([later.captures.cents, later.refunds, later.recordedNetCents], [1900, { count: 1, cents: 400, orderBeforePeriod: { count: 1, cents: 400 } }, 1500])
  assert.equal(x.unexpected, 0)
  assert.deepEqual(x.calls, [])
  console.log('Payment period upgrade on a populated store, predecessor undo with writes, and forward return passed.')
} finally { await worker.runtime.dispose() }
