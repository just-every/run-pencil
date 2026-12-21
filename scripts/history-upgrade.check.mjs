// Run with the actual predecessor build, agent surface and migrations in one directory.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unstable_splitSqlQuery } from 'wrangler'
import { signedWorker } from '../tests/helpers/signed-worker.ts'
import { scoreForm } from '../tests/agent-door/follow-up-fixture.mjs'

const directory = process.argv[2]
const surface = JSON.parse(await readFile(join(directory, 'agent-surface.json'), 'utf8'))
let outbound = 0
const worker = await signedWorker(async () => { outbound++; throw Error('Unexpected outbound request') }, 'rer', { directory, surface })
try {
  const { door, api } = worker
  const { flowId } = await scoreForm(api)
  const call = async (name, args = {}) => {
    const reply = await door.tool('pencil.flows.' + name, { flowId, ...args })
    assert.ok(reply.result?.structuredContent, name)
    return reply.result.structuredContent
  }
  const change = async verb => {
    const { flow } = await call('read')
    return call(verb, { expected_revision: flow.draftVersion + ':' + flow.status, idempotency_key: randomUUID() })
  }
  const hasHistory = async () => (await door.mcp('tools/list')).result.tools.some(t => t.name === 'pencil.flows.history')
  assert.equal(await hasHistory(), false)
  await change('close')
  const at = new Date().toISOString()
  await change('reopen')
  const first = (await call('read')).flow.currentPublishedRevisionId
  const db = await worker.runtime.getD1Database('DB')
  const sql = await readFile('migrations/core/0088_flow_admissions.sql', 'utf8')
  await db.batch(unstable_splitSqlQuery(sql).map(query => db.prepare(query)))
  await worker.restart('.')
  assert.equal(await hasHistory(), true)
  const legacy = await call('history', { at })
  assert.equal(legacy.publication.revisionId, first)
  assert.equal(legacy.admission.state, 'unknown')
  assert.deepEqual(legacy.changes, [])
  assert.equal((await call('history')).admission.state, 'open')
  await change('close')
  const closed = await call('history')
  assert.equal(closed.admission.state, 'closed')
  await worker.restart(directory)
  assert.equal(await hasHistory(), false)
  assert.equal((await call('read')).flow.status, 'closed')
  await change('reopen')
  await worker.restart('.')
  assert.equal((await call('history', { at })).admission.state, 'unknown')
  assert.equal((await call('history', { at: closed.at })).admission.state, 'closed')
  assert.deepEqual((await call('history')).changes.map(e => e.reason), ['reopened', 'manual'])
  assert.equal(outbound, 0)
  assert.ok(door.points.every(p => p.ok))
  console.log('Signed predecessor, upgrade, same-store undo and return passed.')
} finally { await worker.runtime.dispose() }
