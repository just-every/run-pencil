import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

const definition = JSON.stringify({ id: 'one', workspace: { href: 'https://api.typeform.com/workspaces/source' } })
const inventory = JSON.stringify({ total_items: 1, page_count: 1, items: [{ id: 'one' }] })

// A local HTTP recorder distinguishes a file preflight refusal from an HTTP
// failure. Use the actual command, flag parsing and filesystem in each case.
async function preflight(files, options) {
  const dir = await mkdtemp(join(tmpdir(), 'typeform-preflight-'))
  let calls = 0
  const server = createServer((_req, res) => { calls++; res.writeHead(418).end() })
  try {
    await Promise.all(Object.entries({ 'form.json': definition, 'state.json': '{"cookies":[],"origins":[]}', ...files })
      .map(([file, data]) => writeFile(join(dir, file), data)))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const script = new URL('../scripts/typeform-move-in.mjs', import.meta.url)
    const child = spawn(process.execPath, [fileURLToPath(script), '--apply', '--base', 'http://127.0.0.1:' + server.address().port,
      '--storage-state', 'state.json', '--definition', 'form.json', ...options], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
    const [status] = await once(child, 'close')
    return { status, calls, events: output.trim().split('\n').map(line => JSON.parse(line)) }
  } finally { server.close(); await rm(dir, { recursive: true, force: true }) }
}

test.each([
  ['mixed workspace files', { roster: JSON.stringify({ id: 'other', members: [] }) }, ['--workspace', 'roster']],
  ['inventory missing a response file', { inventory }, ['--inventory', 'inventory']],
  ['inventory smaller than the source workspace', { inventory, roster: JSON.stringify({ id: 'source', members: [], forms: { count: 2 } }) },
    ['--workspace', 'roster', '--inventory', 'inventory', '--responses', '']],
  ['a null form inventory', { inventory: 'null' }, ['--inventory', 'inventory', '--responses', '']],
  ['an empty named response file', { inventory, responses: '' }, ['--inventory', 'inventory', '--responses', 'responses']],
  ['invalid UTF-8 in the response file', { responses: Buffer.from([0x41, 0xff]) }, ['--responses', 'responses']],
])('%s is refused before transmitting any files', async (_name, files, options) => {
  const result = await preflight(files, options)
  assert.equal(result.status, 1)
  assert.equal(result.calls, 0)
  assert.equal(result.events.at(-1).stage, 'failed')
})

test('an explicit zero-response declaration reaches the real review door', async () => {
  const result = await preflight({ inventory }, ['--inventory', 'inventory', '--responses', ''])
  assert.equal(result.calls, 1)
  assert.equal(result.status, 1)
  assert.match(result.events.at(-1).message, /HTTP 418/)
})
