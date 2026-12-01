import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, test } from 'vitest'
import { workerApp } from '../../src/core/app/worker'
import { operatorApiPermission } from '../../src/core/app/operator-access'
import type { BuilderDraft, Operator } from '../../src/core/app/api'
import type { SavedViewDetail, SharedReport } from '../../src/core/features/reporting'
import { workspaceRoles, type WorkspaceRole } from '../../src/core/shared/workspaceRoles'
import { contract } from '../../src/test/contract'
import { developmentInbox } from '../helpers/development-outbox'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { collectSharedReportScenario } from '../shared-report-scenario'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
const origin = 'http://localhost'
const ownerEmail = 'owner@aurora-coffee.test'
let serial = 0
function client(cookie = '') {
  return (path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST') =>
    SELF.fetch(origin + path, {
      method, redirect: 'manual', headers: { ...devKeyHeaders, Host: 'localhost', Origin: origin, Cookie: cookie,
        'content-type': 'application/json', 'CF-Connecting-IP': `198.19.119.${++serial % 250}` },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    })
}
type Client = ReturnType<typeof client>
function checked(request: Client) {
  return async <T,>(path: string, data?: unknown, method?: string): Promise<T> => {
    const response = await request(path, data, method)
    expect(response.ok, response.ok ? path : `${path}: ${await response.text()}`).toBe(true)
    return response.status === 204 ? undefined as T : response.json<T>()
  }
}
async function signIn(email: string, invited = false) {
  const request = client()
  if (!invited) expect((await request('/auth/magic-link', { email })).status).toBe(202)
  const inbox = await developmentInbox(request, email)
  const response = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
  expect(response.status).toBe(303)
  return client(response.headers.get('set-cookie')!.split(';')[0])
}
async function invite(owner: Client, role: Exclude<WorkspaceRole, 'owner'>, email: string) {
  const { id } = await checked(owner)<{ id: string }>('/api/app/operators', { email, role, displayName: role })
  return { id, request: await signIn(email, true) }
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  expect((await client()('/health')).status).toBe(200)
})

test('every registered operator API has an explicit role permission', () => {
  const unmapped = workerApp.routes
    .filter(({ method, path }) => method !== 'ALL' && path.startsWith('/api/app/') && !operatorApiPermission(method, path))
    .map(({ method, path }) => `${method} ${path}`)
  expect([...new Set(unmapped)]).toEqual([])
})

contract(['ROLE-001'], 'five native workspace roles enforce operator routes and share the aggregate disclosure boundary', async () => {
  const owner = await signIn(ownerEmail)
  const call = checked(owner)
  const admin = await invite(owner, 'admin', 'role-admin@example.test')
  const editor = await invite(owner, 'editor', 'role-editor@example.test')
  const analyst = await invite(admin.request, 'analyst', 'role-analyst@example.test')
  const viewer = await invite(owner, 'viewer', 'role-viewer@example.test')
  const clients: Record<WorkspaceRole, Client> = { owner, admin: admin.request, editor: editor.request, analyst: analyst.request, viewer: viewer.request }
  expect((await call<Operator[]>('/api/app/operators')).map(person => person.role).sort()).toEqual([...workspaceRoles].sort())

  const scenario = await collectSharedReportScenario(call, 'workspace-role-disclosure')
  const draft = await call<BuilderDraft>(scenario.path + '/draft')
  const template = await call<{ id: string }>(scenario.path + '/templates', { name: 'Role test template', source: 'draft', expectedVersion: draft.flow.draftVersion })
  const policies = { autorunEnabled: false, autorunMinimum: 5, selection: 'highest-impact', disclosureThreshold: 5 }
  await call('/api/app/analysis/policies', policies, 'PUT')
  const saved = await call<SavedViewDetail>(scenario.path + '/saved-views', {
    name: 'Plan and renewal', revisionId: scenario.revisionId, filter: {},
    cohorts: [{ id: 'nested', name: 'Main campaign', filter: { collectorId: scenario.subsetCollectorId } }],
    crosstabs: [
      { id: 'plan-renewal', rows: `question:${scenario.planId}`, columns: `question:${scenario.renewalId}` },
      { id: 'multi-renewal', rows: `question:${scenario.multiId}`, columns: `question:${scenario.renewalId}` },
      { id: 'identity', rows: `hidden:${scenario.identityFieldId}`, columns: `question:${scenario.renewalId}` },
    ], charts: [],
  })
  const share = await call<{ token: string }>(`/api/app/saved-views/${saved.view.id}/shares`, {})

  const all = workspaceRoles, managers = ['owner', 'admin'], authors = [...managers, 'editor']
  const rawReaders = [...authors, 'analyst'], researchers = [...managers, 'analyst']
  const cases = [
    { path: '/api/app/dashboard', allowed: all },
    { path: scenario.path + '/draft', allowed: authors, permission: 'edit flows' },
    { path: scenario.path + '/results', allowed: all },
    { path: '/api/app/distribution/contacts', allowed: authors, permission: 'manage distribution' },
    { path: scenario.path + '/ledger', allowed: rawReaders, permission: 'read response ledger' },
    { path: scenario.path + '/responses/export/start?format=json', allowed: rawReaders, permission: 'export responses' },
    { path: '/api/app/analysis', allowed: researchers, permission: 'run analysis' },
    { path: '/api/app/actions', allowed: researchers, permission: 'manage actions' },
    { path: '/api/app/operators', allowed: managers, permission: 'manage operators' },
    { path: '/api/app/connections/task', allowed: managers, permission: 'manage connections' },
    { path: '/api/app/connections/task', method: 'DELETE', data: {}, allowed: managers, permission: 'manage connections' },
    { path: scenario.path + '/retention', allowed: managers, permission: 'manage retention' },
    { path: '/api/app/audit', allowed: managers, permission: 'read audit log' },
    { path: '/api/app/workspace', method: 'PUT', data: { timeZone: 'UTC', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, allowed: managers, permission: 'manage settings' },
  ]
  for (const role of all) {
    const session = await checked(clients[role])('/auth/session')
    expect(session).toMatchObject({ operator: { role } })
    for (const { path, method, data, allowed, permission } of cases) {
      const response = await clients[role](path, data, method)
      if (allowed.includes(role)) expect(response.status, `${role} ${path}`).toBe(200)
      else {
        expect(response.status, `${role} ${path}`).toBe(403)
        expect(await response.json()).toMatchObject({ error: 'FORBIDDEN', permission })
      }
    }

    const slug = `roles-publish-${role}`
    const form = await call<{ id: string }>('/api/app/flows', { title: slug, slug, template: 'feedback' })
    const path = `/api/app/flows/${form.id}`
    const before = await call<BuilderDraft>(path + '/draft')
    const attempt = await clients[role](path + '/publish', { expectedVersion: before.flow.draftVersion })
    expect(attempt.status, `${role} publish`).toBe(authors.includes(role) ? 201 : 403)
    if (!authors.includes(role)) {
      expect(await attempt.json()).toMatchObject({ error: 'FORBIDDEN', permission: 'publish flows' })
      expect(await call(path + '/draft')).toEqual(before)
      expect((await owner(path + '/results')).status).toBe(404)
    }
  }
  for (const role of ['editor', 'analyst', 'viewer'] as const) {
    const denied = await clients[role](`/api/app/templates/${template.id}`, undefined, 'DELETE')
    expect(denied.status).toBe(403)
    expect(await denied.json()).toMatchObject({ permission: 'retire templates' })
    expect(await call('/api/app/templates')).toContainEqual(expect.objectContaining({ id: template.id }))
  }
  expect((await admin.request(`/api/app/templates/${template.id}`, undefined, 'DELETE')).status).toBe(204)
  expect(await call('/api/app/templates')).not.toContainEqual(expect.objectContaining({ id: template.id }))

  const readViewer = checked(viewer.request)
  const live = await readViewer<{ report: SharedReport }>(scenario.path + '/results')
  expect(live.report.cohorts[0].responseCount).toBe(43)
  const viewerSaved = await readViewer<SavedViewDetail>(`/api/app/saved-views/${saved.view.id}`)
  const shared = await checked(client())<SharedReport>(`/api/public/reports/${share.token}`)
  expect(viewerSaved.report).toEqual(shared)
  expect(viewerSaved.view).not.toHaveProperty('definition')
  const [main, subset] = viewerSaved.report.cohorts
  expect(main.questions.find(question => question.id === scenario.planId)?.distribution).toContainEqual({ label: 'Scale', count: 8 })
  expect(main.crosstabs).toEqual([
    expect.objectContaining({ id: 'plan-renewal', withheld: true, reason: expect.stringContaining('recoverable') }),
    expect.objectContaining({ id: 'multi-renewal', withheld: false }),
  ])
  expect(subset).toMatchObject({ responseCount: 40, breakdownWithheld: true, questions: [], crosstabs: [] })
  for (const value of [...scenario.receipts, scenario.identityFieldId, scenario.identityValue, scenario.rareValue, scenario.excerpt]) {
    expect(JSON.stringify({ live, viewerSaved })).not.toContain(value)
  }
  expect((await viewer.request(scenario.path + '/questions/text')).status).toBe(403)
  expect((await viewer.request(scenario.path + '/responses/export', { token: 'invalid' })).status).toBe(403)
  expect((await viewer.request(scenario.path + '/results?search=Scale')).status).toBe(400)

  const created = await analyst.request('/api/app/actions', {
    title: 'Review renewal results', rationale: 'Follow up on the saved results', ownerOperatorId: analyst.id,
    reviewDate: '2099-01-01', evidence: { flowId: scenario.flow.id, revisionId: scenario.revisionId },
    metric: { name: 'Renewal', unit: 'percent', direction: 'increase', baselineValue: 50, baselineSource: 'Renewal study', baselineObservedAt: new Date().toISOString() },
  })
  expect(created.status, created.ok ? '' : await created.text()).toBe(201)

  const stamp = new Date().toISOString()
  await env.DB.prepare("INSERT INTO workspaces (id,name,time_zone,created_at,updated_at) VALUES ('roles-foreign','Foreign','UTC',?,?)").bind(stamp, stamp).run()
  await env.DB.prepare("UPDATE flows SET workspace_id='roles-foreign' WHERE id=?").bind(scenario.flow.id).run()
  expect((await viewer.request(scenario.path + '/results')).status).toBe(404)
}, 60_000)

contract(['ROLE-001', 'OPER-002'], 'Owner grants take effect on existing sessions and parallel changes cannot remove the last active Owner', async () => {
  const owner = await signIn(ownerEmail)
  const list = () => checked(owner)<Operator[]>('/api/app/operators')
  const original = (await list()).find(person => person.email === ownerEmail)!
  const peer = await invite(owner, 'admin', 'role-transfer@example.test')
  const role = (id: string, value: WorkspaceRole, actor = owner) => actor(`/api/app/operators/${id}/role`, { role: value }, 'PATCH')
  const remove = (id: string, actor = owner) => actor(`/api/app/operators/${id}`, undefined, 'DELETE')
  expect((await role(original.id, 'viewer')).status).toBe(403)
  expect((await remove(original.id)).status).toBe(403)
  expect((await role(peer.id, 'owner', peer.request)).status).toBe(403)
  expect((await role(peer.id, 'owner')).status).toBe(204)
  expect((await peer.request('/api/app/backup/check', {})).status).toBe(400)
  expect((await role(peer.id, 'viewer')).status).toBe(204)
  expect((await peer.request('/api/app/operators')).status).toBe(403)
  expect((await peer.request('/api/app/dashboard')).status).toBe(200)
  const audit = await checked(owner)<{ rows: Array<{ kind: string; details: unknown }> }>('/api/app/audit?kind=operator.role_changed')
  expect(audit.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'operator.role_changed', details: { role: 'owner' } }),
    expect.objectContaining({ kind: 'operator.role_changed', details: { role: 'viewer' } }),
  ]))
  expect((await role(peer.id, 'owner')).status).toBe(204)
  const attempts = await Promise.all([remove(peer.id), role(original.id, 'viewer', peer.request)])
  expect(attempts.map(response => response.status).filter(status => status === 204)).toHaveLength(1)
  const remaining = await env.DB.prepare("SELECT id FROM operators WHERE workspace_id=(SELECT workspace_id FROM operators WHERE id=?) AND role='owner'").bind(original.id).all<{ id: string }>()
  expect(remaining.results).toHaveLength(1)
})
