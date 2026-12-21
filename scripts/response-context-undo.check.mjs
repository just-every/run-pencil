// Pass the unmodified predecessor directory with dist, migrations/core and agent-surface.json.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unstable_splitSqlQuery } from 'wrangler'
import { signedWorker } from '../tests/helpers/signed-worker.ts'
import { accessToken } from '../src/base/agent-door/conformance/crypto.mjs'

const directory = process.argv[2]
const surface = JSON.parse(await readFile(join(directory, 'agent-surface.json'), 'utf8'))
let outbound = 0
const worker = await signedWorker(async () => {
  outbound++
  throw Error('No external requests permitted')
}, 'rer', { directory, surface })
try {
  const { api, door } = worker
  const { id: flowId } = await api('/api/app/flows', { title: 'Suggestions', slug: 'suggestions' })
  const path = '/api/app/flows/' + flowId, base = '/api/public/flows/suggestions'
  const draft = () => api(path + '/draft')
  for (const step of [
    { kind: 'question', questionType: 'short_text', prompt: 'Suggestion', required: true },
    { kind: 'completion', questionType: null, prompt: 'Thanks' },
  ]) await api(path + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
  const { steps, flow } = await draft()
  const { revision } = await api(path + '/publish', { expectedVersion: flow.draftVersion })
  await api(path + '/notifications', { mode: 'off' }, 'PUT')
  const query = { flowId, revisionId: revision.id, questionIds: [steps[0].id], limit: 1 }
  const inputs = []
  for (const value of ['Indigo', 'Ochre']) {
    const { sessionId, sessionToken, loadTime } = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop' })
    inputs.push({ sessionId, sessionToken, loadTime, idempotencyKey: crypto.randomUUID(), answers: [{ stepId: steps[0].id, value }] })
  }
  await new Promise(resolve => setTimeout(resolve, 5100))
  const ids = []
  for (const input of inputs) ids.push((await api(base + '/responses', input)).responseId)
  const read = async after => (await door.tool('pencil.flows.response_context', { ...query, after },
    { token: await accessToken(door, { scope: 'pencil.responses.read' }) })).result
  const check = async () => {
    const first = (await read()).structuredContent
    const last = (await read(first.next)).structuredContent
    assert.deepEqual([...first.items, ...last.items].map(item => item.responseId), ids)
    assert.equal(last.next, null)
    return first.next
  }
  const old = await check()
  const db = await worker.runtime.getD1Database('DB')
  const sql = await readFile('migrations/core/0090_response_context.sql', 'utf8')
  await db.batch(unstable_splitSqlQuery(sql).map(query => db.prepare(query)))
  await worker.restart('.')
  const refusal = await read(old)
  assert.equal(refusal.isError, true)
  assert.equal(refusal.structuredContent, undefined)
  assert.match(refusal.content[0].text, /discard.*restart.*without.*after/i)
  const current = await check()
  await worker.restart(directory)
  assert.equal((await read(current)).isError, true)
  const rolledBack = await check()
  await worker.restart('.')
  assert.equal((await read(rolledBack)).isError, true)
  await check()
  assert.equal(outbound, 0)
  console.log('Old positions refused, unchanged native answers read across upgrade, same-store undo and return.')
} finally { await worker.runtime.dispose() }
