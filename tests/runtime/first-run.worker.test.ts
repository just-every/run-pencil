import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { applyFirstRun } from '../../src/core/app/first-run'
import worker, { initializePencil } from '../../src/core/app/worker'
import { contrastRatio, neutralBrand, publicBrandConfig, withFormBrand } from '../../src/core/features/brand/brand'
import { createPencilPlatform } from '../../src/core/platform/runtime'
import { publicSeedConfig } from '../../src/ext/config'
import { contract } from '../../src/test/contract'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

const content = {
  name: 'Juniper Bicycle Repair',
  timeZone: 'US/Mountain',
  offers: [{ name: 'Bike tune-ups' }, { name: 'Flat tire repairs' }, { name: 'BIKE TUNE-UPS' }],
}
const origin = 'http://localhost:4310'
const bindings = { ...env, APP_ORIGIN: origin, SEED_SAMPLE_DATA: 'false' }
const count = async (table: string) => (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n

contract(['HOME-001', 'WS-001', 'BRAND-001', 'DASH-001', 'FLOW-001'], 'company setup publishes an editable anonymous first flow only once, preserving subsequent staff choices', async () => {
  const request = new Request(origin + '/api/public/flows/customer-feedback')
  const fetchFirst = (run = content) => withFirstRun(worker, { content: run, apply: (runtime: typeof bindings, values) => applyFirstRun(runtime.DB, values) }).fetch(request, bindings, {} as ExecutionContext)
  const results = await Promise.all([fetchFirst(), fetchFirst()])
  for (const result of results) expect(result.status).toBe(200)
  const flow = await results[0].json() as { flow: { title: string }; choices: { label: string }[] }
  expect(flow.flow.title).toBe('Juniper Bicycle Repair feedback')
  expect(flow.choices.map(choice => choice.label)).toEqual(expect.arrayContaining(['Great', 'Good', 'Could be better', 'Bike tune-ups', 'Flat tire repairs']))
  expect(flow.choices).toHaveLength(5)
  const savedFlow = await env.DB.prepare("SELECT id, status, draft_version FROM flows WHERE slug = 'customer-feedback'").first()
  expect(savedFlow).toMatchObject({ status: 'open', draft_version: 1 })
  expect(await env.DB.prepare('SELECT name, time_zone, brand_accent, public_flow_slug, first_run_completed_at FROM workspaces').first()).toMatchObject({
    name: content.name, time_zone: 'America/Denver', brand_accent: neutralBrand.accent, public_flow_slug: 'customer-feedback', first_run_completed_at: expect.any(String),
  })
  expect(await count('flows')).toBe(1)
  expect(await count('flow_revisions')).toBe(2)
  expect(await count('responses')).toBe(0)
  expect(await count('notification_preferences')).toBe(0)
  expect(await count('rer_first_run')).toBe(1)
  expect(await env.DB.prepare("SELECT actor_operator_id, subject_id, details_json FROM audit_entries WHERE kind = 'first_run.applied'").first()).toMatchObject({
    actor_operator_id: null, subject_id: savedFlow?.id, details_json: '{"source":"installer","revision":1}',
  })

  await env.DB.prepare("UPDATE workspaces SET name = 'Staff name', time_zone = 'UTC', public_flow_slug = NULL").run()
  await env.DB.prepare("UPDATE flows SET status = 'closed'").run()
  await fetchFirst({ ...content, name: 'Updated company answers' })
  expect(await env.DB.prepare('SELECT name, time_zone, public_flow_slug FROM workspaces').first()).toEqual({
    name: 'Staff name', time_zone: 'UTC', public_flow_slug: null,
  })
  expect(await env.DB.prepare('SELECT id, status FROM flows').first()).toEqual({ id: savedFlow?.id, status: 'closed' })
  expect(await count('flow_revisions')).toBe(2)
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_entries WHERE kind = 'first_run.applied'").first('n')).toBe(1)
})

contract('BRAND-001', 'manual setup gives the default action contrast on paper and keeps saved business and form colours', async () => {
  const { workspace, brand } = await initializePencil(createPencilPlatform(origin, bindings))
  const id = await workspace.ensurePrimaryWorkspace()
  await workspace.completeSetup(id, content.name, content.timeZone)
  const config = publicBrandConfig(await brand.get(id), publicSeedConfig)
  const { accent, accentText, background } = config.publicFlowTheme
  expect(accent).toBe(neutralBrand.accent)
  expect(contrastRatio(accent, background)).toBeGreaterThanOrEqual(3)
  expect(contrastRatio(accent, '#fbf4e6')).toBeGreaterThanOrEqual(3)
  expect(contrastRatio(accent, accentText!)).toBeGreaterThanOrEqual(4.5)

  await brand.save(id, { name: content.name, supportingLine: '', accent: '#d4d4d4', publicFlowSlug: null })
  await workspace.ensurePrimaryWorkspace()
  const saved = publicBrandConfig(await brand.get(id), publicSeedConfig)
  expect(saved.publicFlowTheme).toMatchObject({ accent: '#d4d4d4', accentText: '#000000' })
  const form = withFormBrand(saved, { name: 'Violet Loom', supportingLine: '', accent: '#7624b2' })
  expect(form.publicFlowTheme).toMatchObject({ accent: '#7624b2', accentText: '#ffffff' })
})

contract('DASH-001', 'the demo bypasses the hook and an existing empty workspace keeps its manual setup', async () => {
  await applyD1Migrations(env.IMPORT_SECOND, __PENCIL_CORE_MIGRATIONS__)
  const db = env.IMPORT_SECOND
  const worker = { async fetch(_request: Request, _env: typeof bindings, _execution: ExecutionContext) { return new Response('Demo') } }
  const wrapped = withFirstRun(worker, { content, apply: (runtime: typeof bindings, values) => applyFirstRun(runtime.DB, values) })
  await wrapped.fetch(new Request(origin), { ...bindings, DB: db, RER_DEMO: '1' }, {} as ExecutionContext)
  expect(await db.prepare('SELECT id FROM workspaces').first()).toBeNull()
  expect(await db.prepare("SELECT name FROM sqlite_schema WHERE name = 'rer_first_run'").first()).toBeNull()
  await db.prepare("INSERT INTO workspaces (id, name, time_zone, created_at, updated_at) VALUES ('manual', 'Staff workspace', 'UTC', '2026-12-02', '2026-12-02')").run()
  await applyFirstRun(db, content)
  await applyFirstRun(db, { ...content, name: 'a'.repeat(101), timeZone: '+05:30' })
  expect(await db.prepare('SELECT name, first_run_completed_at FROM workspaces').first()).toEqual({
    name: 'Staff workspace', first_run_completed_at: null,
  })
  expect(await db.prepare('SELECT id FROM flows').first()).toBeNull()
})
