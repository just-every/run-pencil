import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { parseCsv } from '../../src/core/features/importing/csv'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { signInEmptyWorkspace } from './authoring-helpers'
import { test, expect } from './fixtures'
import { openStateDatabase, stateDatabaseFile } from './state-database'

const run = promisify(execFile)
const fixture = 'tests/fixtures/typeform-move-in'
async function checkHistory(db: DatabaseSync, flowId: string, form: 'workshop' | 'winter-pilot') {
  const { rows: [headers, ...rows], errors } = parseCsv(await readFile(join(fixture, form + '.responses.csv'), 'utf8'))
  expect(errors).toEqual([])
  const answers = db.prepare(`SELECT s.prompt, a.value_json FROM response_answers a JOIN responses r ON r.id=a.response_id
    JOIN flow_steps s ON s.revision_id=r.revision_id AND s.stable_id=a.step_id WHERE r.flow_id=? AND r.id=?`)
  const times = db.prepare('SELECT started_at,completed_at FROM responses WHERE flow_id=? AND id=?')
  const choiceLabels = new Map(db.prepare(`SELECT c.stable_id,c.label FROM choice_options c JOIN flow_steps s ON s.id=c.step_id
    JOIN form_import_revisions i ON i.revision_id=s.revision_id WHERE i.flow_id=?`).all(flowId).map(c => [c.stable_id, c.label]))
  for (const [index, row] of rows.entries()) {
    const id = 'i_' + createHash('sha256').update(flowId + ':response-' + (index + 2)).digest('hex').slice(0, 28)
    expect(times.get(flowId, id)).toEqual({ started_at: new Date(row[1].replace(' ', 'T') + 'Z').toISOString(),
      completed_at: new Date(row[2].replace(' ', 'T') + 'Z').toISOString() })
    const native = Object.fromEntries(answers.all(flowId, id).map(a => {
      const value = JSON.parse(String(a.value_json))
      return [a.prompt, Array.isArray(value) ? value.map(v => choiceLabels.get(v)) : value]
    }))
    const expected: Record<string, unknown> = {}
    for (const column of [4, 5, 6]) if (row[column]) expected[headers[column]] = row[column]
    if (form === 'workshop') {
      const choices = row.slice(7, 10).filter(Boolean)
      if (choices.length) expected['What did you use?'] = choices
      expected[headers[10]] = row[10]
      expected[headers[11]] = Number(row[11])
      expected[headers[12]] = row[12] === '1'
    }
    expect(native).toEqual(expected)
  }
}

test('the agent command reviews, applies and replays the full Typeform inventory', async ({ page, baseURL }) => {
  test.setTimeout(180_000)
  await signInEmptyWorkspace(page)
  const owner = (await (await page.request.get('/api/app/operators')).json())[0]
  const roster = JSON.parse(await readFile(join(fixture, 'workspace.json'), 'utf8'))
  roster.members[0] = { role: 'owner', name: owner.displayName, email: owner.email }
  // Both viewport projects share this installation. Each moves its own people.
  for (const [i, person] of roster.members.slice(1).entries()) person.email = `person-${i}-${owner.id}@example.test`
  const dir = await mkdtemp(join(tmpdir(), 'pencil-typeform-'))
  const db = openStateDatabase(stateDatabaseFile(process.env.PENCIL_MIGRATION_STATE!))
  try {
    const session = join(dir, 'session.json'), workspace = join(dir, 'workspace.json')
    await page.context().storageState({ path: session })
    await writeFile(workspace, JSON.stringify(roster))
    const args = ['scripts/typeform-move-in.mjs', '--base', baseURL!, '--storage-state', session, '--workspace', workspace,
      '--inventory', join(fixture, 'forms.json'), ...[1, 2, 3, 4].flatMap(row => ['--active-owner', String(row)]),
      ...['workshop', 'winter-pilot'].flatMap(name => ['--definition', join(fixture, name + '.form.json'), '--responses', join(fixture, name + '.responses.csv')])]
    const move = async (...options: string[]) => {
      const { stdout } = await run(process.execPath, [...args, ...options])
      return stdout.trim().split('\n').map(line => JSON.parse(line))
    }
    const jobs = async () => (await page.request.get('/api/app/imports')).json()
    const effects = () => ['oa_tokens', 'oa_sessions', 'mail_deliveries', 'notification_deliveries', 'response_outbox']
      .map(table => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n)
    const before = effects()
    const reviewed = await move()
    expect(reviewed.filter(line => line.stage === 'form-review').map(line => line.receipt.responses.input)).toEqual([240, 128])
    expect(await jobs()).toEqual([])
    const applied = await move('--apply')
    const receipts = applied.filter(line => line.stage === 'form-reconciled')
    expect(receipts.map(line => [line.input, line.carried, line.replay])).toEqual([[240, 240, false], [128, 128, false]])
    // This fixture shares an installation with the seed workspace. Only its
    // existing owner can match; a new native owner could read both businesses.
    expect(applied.find(line => line.stage === 'roster-reconciled')).toMatchObject({ carried: 1, counts: { input: 8, added: 0, existing: 1, unsupported: 7 } })
    const stored = db.prepare(`SELECT r.id,r.started_at,r.completed_at,a.step_id,a.value_json FROM responses r
      JOIN response_answers a ON a.response_id=r.id WHERE r.flow_id IN (?,?) ORDER BY r.id,a.step_id`)
    const ids = receipts.map(line => line.flowId) as [string, string]
    const snapshot = stored.all(...ids), completed = await jobs()
    await checkHistory(db, ids[0], 'workshop')
    await checkHistory(db, ids[1], 'winter-pilot')
    expect(snapshot).toHaveLength(1967)
    expect(new Set(snapshot.map(row => row.id)).size).toBe(368)
    const replay = await move('--apply')
    expect(replay.filter(line => line.stage === 'form-reconciled').map(line => [line.carried, line.replay])).toEqual([[240, true], [128, true]])
    expect(replay.find(line => line.stage === 'roster-reconciled')).toMatchObject({ carried: 1, counts: { added: 0, existing: 1 } })
    expect(stored.all(...ids)).toEqual(snapshot)
    expect(await jobs()).toEqual(completed)
    expect(effects()).toEqual(before)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
