import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/development-outbox'
import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import { FlowRepository } from '../../src/core/features/flows/repository'
import { contract } from '../../src/test/contract'
import { foundationFixture } from './foundation-fixture'
declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))
let serial = 0
async function request(path: string, method = 'GET', cookie = '', body?: string, origin = 'http://localhost') {
  return SELF.fetch(`http://localhost${path}`, { method, redirect: 'manual', headers: { Host: 'localhost', ...devKeyHeaders, cookie, origin, 'content-type': 'application/json', 'CF-Connecting-IP': `198.19.1.${++serial}` }, ...(body === undefined ? {} : { body }) })
}
async function login(email: string) {
  expect((await request('/auth/magic-link', 'POST', '', JSON.stringify({ email }))).status).toBe(202)
  const inbox = await developmentInbox(path => request(path), email)
  return (await request('/auth/confirm', 'POST', '', JSON.stringify({ token: inbox.messages[0].magicLinkToken }))).headers.get('set-cookie')!.split(';')[0]
}
async function authorizeWorkspaceMutations() {
  const cases = [
    ["every private mutation route rejects sessionless, cross-origin and malformed requests before product writes", async () => {
      const f = await foundationFixture('boundary-matrix')
      const cookie = await login('owner@aurora-coffee.test')
      const flow = `/api/app/flows/${f.flow.flowId}`
      const routes: Array<[string, string]> = [
        ['PUT','/api/app/surveys/settings'],['PUT',`${flow}/targeted-survey`],
        ['PUT','/api/app/workspace'],['POST','/api/app/operators'],['DELETE',`/api/app/operators/${f.operatorId}`],
        ['POST','/api/app/flows'],['POST',`${flow}/duplicate`],['PUT',`${flow}/draft`],['POST',`${flow}/draft/steps`],
        ['POST',`${flow}/draft/steps/nonexistent/duplicate`],['DELETE',`${flow}/draft/steps/nonexistent`],['PUT',`${flow}/draft/order`],
        ['PUT',`${flow}/draft/branches`],['POST',`${flow}/draft/preview`],['POST',`${flow}/publish`],['POST',`${flow}/close`],['POST',`${flow}/reopen`],['POST',`${flow}/archive`],
        ['POST',`${flow}/draft/steps/nonexistent/discussion`],['POST',`${flow}/draft/steps/nonexistent/discussion/resolve`],['POST','/api/app/draft-mentions/nonexistent/read'],
        ['POST','/api/app/responses/nonexistent/release'],['DELETE','/api/app/responses/nonexistent/quarantine'],['DELETE','/api/app/responses/nonexistent'],
        ['POST','/api/app/distribution/contacts'],['POST','/api/app/distribution/contacts/nonexistent/erase'],['POST','/api/app/distribution/contacts/nonexistent/consent'],
        ['POST',`${flow}/distribution`],['POST','/api/app/distribution/deliveries/nonexistent/retry'],
      ]
      const names = (await env.DB.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('public_rate_limit_windows','operator_sessions')").all<{ name: string }>()).results.map(r => r.name)
      const snapshot = async () => (await env.DB.batch(names.map(name => env.DB.prepare(`SELECT * FROM "${name}" ORDER BY rowid`)))).map(r => r.results)
      const before = await snapshot()
      for (const [method, path] of routes) {
        expect((await request(path, method, '', '{')).status, path).toBe(401)
        expect((await request(path, method, cookie, '{', 'https://untrusted.invalid')).status, path).toBe(403)
        const malformed = await request(path, method, cookie, '{')
        expect(malformed.status, path).toBe(400)
        expect(await malformed.json()).toMatchObject({ error: 'VALIDATION_ERROR' })
      }
      expect(await snapshot()).toEqual(before)
    }],
    ["a second equal operator edits another operators flow while foreign workspace IDs never become ownership authority", async () => {
      const f = await foundationFixture('equal-operators')
      await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Original', required: true })
      await f.add({ kind: 'completion', questionType: null, prompt: 'Done' })
      const owner = await login('owner@aurora-coffee.test')
      expect((await request('/api/app/operators', 'POST', owner, JSON.stringify({ email: 'peer@example.test', displayName: 'Synthetic peer' }))).status).toBe(201)
      const peer = await login('peer@example.test')
      const draft = await f.draft()
      for (const path of ['/api/app/dashboard','/api/app/workspace','/api/app/operators',`/api/app/flows/${f.flow.flowId}/draft`,'/api/app/distribution/contacts']) expect((await request(path, 'GET', peer)).status).toBe(200)
      expect((await request(`/api/app/flows/${f.flow.flowId}/draft`, 'PUT', peer, JSON.stringify({ stepId: draft.steps[0].id, prompt: 'Peer accepted edit', required: true, expectedVersion: draft.flow.draftVersion, workspaceId: 'forged' }))).status).toBe(200)
      expect((await f.draft()).steps[0].prompt).toBe('Peer accepted edit')
      await f.publish()
      for (const path of ['results','ledger','distribution','responses/export/start?format=json']) expect((await request(`/api/app/flows/${f.flow.flowId}/${path}`, 'GET', peer)).status).toBe(200)
      const stamp = new Date().toISOString()
      await env.DB.prepare("INSERT INTO workspaces (id,name,time_zone,created_at,updated_at) VALUES ('foreign-boundary-workspace','Foreign','UTC',?,?)").bind(stamp,stamp).run()
      const other = await f.services.flows.createDraftFlow({ workspaceId: 'foreign-boundary-workspace', title: 'Private foreign title', slug: 'private-foreign-title' })
      for (const path of ['draft','results','ledger','distribution','responses/export/start?format=json','targeted-survey']) {
        const response = await request(`/api/app/flows/${other.id}/${path}`, 'GET', peer)
        expect(response.status, path).toBe(404)
        expect(await response.text()).not.toContain('Private foreign title')
      }
      const targeting = { enabled: true, path: '/account', event: '', attributes: {}, samplePercent: 100, cooldownDays: 30, version: 0 }
      expect((await request(`/api/app/flows/${other.id}/targeted-survey`, 'PUT', peer, JSON.stringify(targeting))).status).toBe(404)
      expect(await env.DB.prepare('SELECT 1 FROM targeted_surveys WHERE flow_id=?').bind(other.id).first()).toBeNull()
      expect((await request(`/api/app/flows/${f.flow.flowId}/targeted-survey`, 'PUT', peer, JSON.stringify(targeting))).status).toBe(200)
      const sharedHost = 'https://surveys.example.test'
      const originalHosts = await env.DB.prepare('SELECT embed_allowed_origins_json AS hosts FROM workspaces WHERE id=?')
        .bind(f.scope.workspaceId).first<string>('hosts')
      await env.DB.prepare('UPDATE workspaces SET embed_allowed_origins_json=? WHERE id IN (?,?)')
        .bind(JSON.stringify([sharedHost]), f.scope.workspaceId, 'foreign-boundary-workspace').run()
      const visitor = crypto.randomUUID()
      const trigger = (workspaceId: string) => request(`/api/public/surveys/${workspaceId}/trigger`, 'POST', '',
        JSON.stringify({ path: '/account', event: '', visitor }), sharedHost)
      try {
        expect((await trigger('foreign-boundary-workspace')).status).toBe(204)
        const admitted = await trigger(f.scope.workspaceId)
        expect(admitted.status).toBe(200)
        const { path } = await admitted.json() as { path: string }
        expect(new URL(path, 'http://localhost').pathname).toBe(`/embed/${f.slug}`)
        expect((await trigger(f.scope.workspaceId)).status).toBe(204)
      } finally {
        await env.DB.prepare('UPDATE workspaces SET embed_allowed_origins_json=? WHERE id=?').bind(originalHosts, f.scope.workspaceId).run()
      }
      for (const suffix of ['close','archive','reopen']) expect((await request(`/api/app/flows/${other.id}/${suffix}`, 'POST', peer, '{}')).status).toBe(404)
      expect((await request(`/api/app/flows/${f.flow.flowId}/close`, 'POST', peer, '{}')).status).toBe(204)
      const actors = (await env.DB.prepare("SELECT actor_operator_id FROM audit_entries WHERE subject_id = ? AND kind = 'flow.closed'").bind(f.flow.flowId).all()).results
      const operator = await env.DB.prepare("SELECT id FROM operators WHERE email = 'peer@example.test'").first<{ id: string }>()
      expect(actors).toEqual([{ actor_operator_id: operator!.id }])
    }],
  ] as const
  for (const [name, run] of cases) {
    try { await run() } catch (cause) { throw new Error(name, { cause }) }
  }
}
async function saveWorkspaceSettings() {
  await foundationFixture('workspace-settings-validation')
  const cookie = await login('owner@aurora-coffee.test')
  const read = async () => {
    const response = await request('/api/app/workspace', 'GET', cookie)
    expect(response.status).toBe(200)
    return response.json() as Promise<import('../../src/core/app/api').WorkspaceSettings>
  }
  const update = (input: unknown) => request('/api/app/workspace', 'PUT', cookie, JSON.stringify(input))
  const original = await read()
  const clock = { timeZone: 'Australia/Brisbane', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }
  const settings = { ...clock, reminderDelayHours: 37, embedAllowedOrigins: ['https://embed.example.test'] }
  try {
    const saved = await update(settings)
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject(settings)
    const retained = await update(clock)
    expect(retained.status).toBe(200)
    expect(await retained.json()).toMatchObject(settings)
    const snapshot = () => env.DB.prepare('SELECT * FROM workspaces WHERE id = ?').bind(original.id).first()
    const before = await snapshot()
    expect(before).toMatchObject({ time_zone: clock.timeZone, sending_window_start: clock.sendingWindowStart, sending_window_end: clock.sendingWindowEnd, reminder_delay_hours: settings.reminderDelayHours, embed_allowed_origins_json: JSON.stringify(settings.embedAllowedOrigins) })
    expect(await read()).toMatchObject(settings)
    const invalidInputs = [
      { timeZone: 'GMT', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' },
      { timeZone: 'UTC', sendingWindowStart: '17:00', sendingWindowEnd: '17:00' },
      { timeZone: 'UTC', sendingWindowStart: '24:00', sendingWindowEnd: '25:00' },
      ...['https://*.example.com', 'https://example.com/path', 'http://example.com', 'https://example.com?secret=x'].map(origin => ({ timeZone: 'UTC', sendingWindowStart: '09:00', sendingWindowEnd: '17:00', embedAllowedOrigins: [origin] })),
    ]
    for (const input of invalidInputs) {
      const response = await update({ ...settings, ...input })
      expect(response.status, JSON.stringify(input)).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'VALIDATION_ERROR' })
      expect(await snapshot()).toEqual(before)
      expect(await read()).toMatchObject(settings)
    }
  } finally {
    expect((await update(original)).status).toBe(200)
  }
}

contract(['BASE-INPUT-001', 'BASE-ACCESS-004', 'OPER-001', 'WS-001', 'WS-002', 'BASE-PUBLIC-002'], "private mutations require a current operator and enforce workspace ownership", async () => {
  await authorizeWorkspaceMutations()
  await saveWorkspaceSettings()
}, 90_000)

async function publishDraftDiscussions() {
  const f = await foundationFixture('discussion-custody')
  await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Question' })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Done' })
  const draft = await f.draft()
  const owner = await login('owner@aurora-coffee.test')
  const invite = await request('/api/app/operators', 'POST', owner, JSON.stringify({ email: 'discussion-peer@example.test', displayName: 'Discussion peer' }))
  expect(invite.status).toBe(201)
  const { id: peerId } = await invite.json() as { id: string }
  const peer = await login('discussion-peer@example.test')

  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspaces (id,name,time_zone,created_at,updated_at) VALUES ('discussion-foreign','Foreign','UTC',?,?)").bind(now, now),
    env.DB.prepare("INSERT INTO operators (id,workspace_id,email,display_name,is_setup_operator,created_at,updated_at) VALUES ('foreign-editor','discussion-foreign','foreign@example.test','Foreign editor',0,?,?)").bind(now, now),
  ])
  const foreign = await f.services.flows.createDraftFlow({ workspaceId: 'discussion-foreign', title: 'Private form', slug: 'private-discussion', template: 'feedback' })
  const foreignDraft = await f.services.flows.getBuilderDraft('discussion-foreign', foreign.id)
  const path = (flowId: string, stepId: string) => `/api/app/flows/${flowId}/draft/steps/${stepId}/discussion`
  const step = draft.steps[0]
  const discussion = path(f.flow.flowId, step.id)
  const foreignDiscussion = path(foreign.id, foreignDraft.steps[0].id)
  const mentions = '/api/app/draft-mentions'
  const body = 'Private draft comment'
  const post = (url: string, mentionedOperatorId: string | null) => request(url, 'POST', owner, JSON.stringify({ body, mentionedOperatorId }))
  expect((await request(discussion)).status).toBe(401)
  expect((await request(mentions)).status).toBe(401)
  expect((await request(foreignDiscussion, 'GET', owner)).status).toBe(404)
  expect((await post(foreignDiscussion, peerId)).status).toBe(404)
  expect((await request(`${foreignDiscussion}/resolve`, 'POST', owner, '{}')).status).toBe(404)
  expect((await post(discussion, 'foreign-editor')).status).toBe(400)
  const nullByte = await request(discussion, 'POST', owner, JSON.stringify({ body: '\u0000invalid comment', mentionedOperatorId: peerId }))
  expect(nullByte.status).toBe(400)
  expect(await nullByte.json()).toMatchObject({ error: 'VALIDATION_ERROR' })
  const empty = await (await request(discussion, 'GET', owner)).json()
  expect(empty).toMatchObject({ thread: null, comments: [], operators: expect.arrayContaining([expect.objectContaining({ id: peerId })]) })
  expect(empty).toMatchObject({ operators: expect.not.arrayContaining([expect.objectContaining({ id: 'foreign-editor' })]) })

  const created = await post(discussion, peerId)
  expect(created.status).toBe(201)
  const { id } = await created.json() as { id: string }
  const readPath = `${mentions}/${id}/read`
  expect(await (await request(mentions, 'GET', owner)).json()).toEqual([])
  expect((await request(readPath, 'POST', owner, '{}')).status).toBe(404)
  const inbox = await request(mentions, 'GET', peer)
  expect(inbox.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await inbox.json()).toMatchObject([{ id, stepId: step.id, readAt: null }])
  expect((await request(readPath, 'POST', peer, '{}')).status).toBe(204)
  expect((await request(`${discussion}/resolve`, 'POST', peer, '{}')).status).toBe(204)
  expect((await post(discussion, peerId)).status).toBe(409)
  expect((await f.draft()).flow.draftVersion).toBe(draft.flow.draftVersion)

  const save = await request(`/api/app/flows/${f.flow.flowId}/draft`, 'PUT', peer, JSON.stringify({
    stepId: step.id, prompt: 'Updated question', required: false, expectedVersion: draft.flow.draftVersion,
  }))
  expect(save.status).toBe(200)
  expect(await save.json()).toMatchObject({ kind: 'updated' })
  expect(await f.publish()).toMatchObject({ kind: 'published' })
  expect((await f.draft()).steps[0]).toMatchObject({ prompt: 'Updated question', lastSavedBy: 'Discussion peer' })
  const published = await request(`/api/public/flows/${draft.flow.slug}`)
  expect(published.status).toBe(200)
  const publicBody = await published.json() as { steps: Array<Record<string, unknown>> }
  expect(JSON.stringify(publicBody)).not.toContain(body)
  expect(publicBody.steps[0]).not.toHaveProperty('lastSavedBy')
  const nextDraftDiscussion = await request(discussion, 'GET', peer)
  expect(nextDraftDiscussion.status).toBe(200)
  expect(await nextDraftDiscussion.json()).toMatchObject({
    thread: { resolvedBy: 'Discussion peer' }, editable: false, comments: [{ body }],
  })
  expect(await (await request(mentions, 'GET', peer)).json()).toMatchObject([{ id, readAt: expect.any(String) }])
  const version = (await f.draft()).flow.draftVersion
  const removed = await request(`/api/app/flows/${f.flow.flowId}/draft/steps/${step.id}`, 'DELETE', peer, JSON.stringify({ expectedVersion: version }))
  expect(removed.status).toBe(200)
  expect(await removed.json()).toMatchObject({ kind: 'deleted' })
  expect((await request(discussion, 'GET', peer)).status).toBe(404)
  expect(await (await request(mentions, 'GET', peer)).json()).toEqual([])

  // Attribution erasure can run while the import kit guards the form graph.
  const fence = 'synthetic-attribution-fence'
  await env.DB.prepare('INSERT INTO form_import_native_publication_fences (stage_id, target_id) VALUES (?, ?)').bind(fence, f.flow.flowId).run()
  try {
    const publishedStep = () => env.DB.prepare(`
      SELECT s.id, s.prompt, s.last_saved_by_operator_id AS saver
      FROM flow_steps s JOIN flow_revisions r ON r.id = s.revision_id
      WHERE r.flow_id = ? AND r.state = 'published' AND s.stable_id = ?
    `).bind(f.flow.flowId, step.id).first<{ id: string; prompt: string; saver: string | null }>()
    const before = await publishedStep()
    expect(before).toMatchObject({ prompt: 'Updated question', saver: peerId })
    expect((await request(`/api/app/operators/${peerId}`, 'DELETE', owner, '{}')).status).toBe(204)
    expect(await publishedStep()).toEqual({ ...before, saver: null })
    await expect(env.DB.prepare("UPDATE flow_steps SET prompt = 'Fenced change' WHERE id = ?").bind(before!.id).run())
      .rejects.toThrow('IMPORT_NATIVE_PUBLICATION_CHANGED')
  } finally {
    await env.DB.prepare('DELETE FROM form_import_native_publication_fences WHERE stage_id = ?').bind(fence).run()
  }
}

async function publishAfterEditorRemoval() {
  const f = await foundationFixture('discussion-publish-erasure')
  await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Question' })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Done' })
  const owner = await login('owner@aurora-coffee.test')
  const editorEmail = 'discussion-publish-editor@example.test'
  const invited = await request('/api/app/operators', 'POST', owner, JSON.stringify({ email: editorEmail, displayName: 'Publishing test editor' }))
  expect(invited.status).toBe(201)
  const { id: editorId } = await invited.json() as { id: string }
  const editor = await login(editorEmail)
  const flow = `/api/app/flows/${f.flow.flowId}`
  const draft = await f.draft()
  const step = draft.steps.find(item => item.kind === 'question')!
  const prompt = 'Question saved before the editor left'
  const saved = await request(`${flow}/draft`, 'PUT', editor, JSON.stringify({
    stepId: step.id, prompt, required: step.required, expectedVersion: draft.flow.draftVersion,
  }))
  expect(await saved.json()).toMatchObject({ kind: 'updated' })
  expect((await f.draft()).steps.find(item => item.id === step.id)).toMatchObject({ prompt, lastSavedBy: 'Publishing test editor' })

  const publishDraft = FlowRepository.prototype.publishDraft
  const publication = vi.spyOn(FlowRepository.prototype, 'publishDraft').mockImplementationOnce(async function (this: FlowRepository, input) {
    expect((await request(`/api/app/operators/${editorId}`, 'DELETE', owner, '{}')).status).toBe(204)
    return publishDraft.call(this, input)
  })
  try {
    const response = await request(`${flow}/publish`, 'POST', owner, JSON.stringify({ expectedVersion: draft.flow.draftVersion + 1 }))
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ kind: 'published' })
    expect(publication).toHaveBeenCalledOnce()
    expect((await f.draft()).steps.find(item => item.id === step.id)).toMatchObject({ prompt, lastSavedBy: null })
  } finally {
    publication.mockRestore()
  }
}

contract(['ROLE-004', 'BASE-ACCESS-004'], 'draft discussions and mentions enforce workspace and recipient scope through publication', async () => {
  await publishDraftDiscussions()
  await publishAfterEditorRemoval()
}, 120_000)
