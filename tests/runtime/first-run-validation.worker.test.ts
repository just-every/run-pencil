import { withFirstRun, type FirstRunContent } from '@runeditrun/rer/modules/first-run'
import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { applyFirstRun } from '../../src/core/app/first-run'
import { contract } from '../../src/test/contract'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

async function expectRefused(input: FirstRunContent, error: RegExp) {
  const { DB } = env
  expect(await DB.prepare('SELECT id FROM workspaces').first()).toBeNull()
  const worker = { async fetch(_request: Request, _env: { DB: D1Database }, _ctx: ExecutionContext) { return new Response(null) } }
  const wrapped = withFirstRun(worker, {
    content: { name: 'Juniper Bicycle Repair', timeZone: 'America/Denver', ...input },
    apply: (bindings: { DB: D1Database }, content) => applyFirstRun(bindings.DB, content),
  })
  await expect(wrapped.fetch(new Request('http://localhost/'), { DB }, {} as ExecutionContext)).rejects.toThrow(error)
  expect(await DB.prepare('SELECT id FROM workspaces').first()).toBeNull()
  expect(await DB.prepare('SELECT id FROM flows').first()).toBeNull()
  expect(await DB.prepare('SELECT id FROM choice_options').first()).toBeNull()
  expect(await DB.prepare('SELECT hash FROM rer_first_run').first()).toBeNull()
}

contract('WS-001', 'company setup refuses a fixed offset before writing any product rows', async () => {
  await expectRefused({ timeZone: '+05:30' }, /IANA time zone/)
})

contract('BRAND-001', 'company setup refuses a control-only business name without marking first run', async () => {
  await expectRefused({ name: '\u0000' }, /business name/)
})

contract('BRAND-001', 'company setup refuses a business name outside the workspace limit without truncating it', async () => {
  await expectRefused({ name: 'a'.repeat(101) }, /business name/)
})

contract('DASH-001', 'company setup refuses a topic that would be truncated by a SQLite reader', async () => {
  await expectRefused({ offers: [{ name: 'Flat repair' }, { name: 'Flat repair\u0000 after hours' }] }, /feedback topic/i)
})
