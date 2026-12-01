import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft, PublicFlow } from '../../src/core/app/api'
import { newThemeDesign, type ThemeEntry } from '../../src/core/shared/formTheme'
import type { BackupArchive } from '../../src/core/features/backup/model'
import { previewFixture, previewImage } from './link-preview-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

const library = '/api/app/brand/themes'

contract('BRAND-002', 'publication validates contrast and freezes each workspace theme and asset until republish', async () => {
  const f = await previewFixture()
  const design = newThemeDesign('#ffffff', '#b7b7b7')
  const name = 'Customer campaign'
  const image = { mime: previewImage.mime, base64: previewImage.base64 }
  const create = await f.call(library, { name, design, image })
  expect(create.status, await create.clone().text()).toBe(201)
  const { id } = await create.json<{ id: string }>()
  const edit = (version: number, patch = {}, removeImage = false) => f.call(`${library}/${id}`, { name, design: { ...design, button: '#18345c', buttonText: '#ffffff', ...patch }, version, ...(removeImage ? { image: null } : {}) }, { method: 'PUT' })
  expect((await f.call(library, undefined, { auth: false })).status).toBe(401)
  expect((await f.call(library, { name: 'Remote media', design: { ...design, image: 'https://example.test/image.png' } })).status).toBe(400)
  expect((await f.call(library, { name: 'Invalid font', design, font: { mime: 'font/woff2', base64: image.base64 } })).status).toBe(400)

  const workspace = crypto.randomUUID(), foreign = crypto.randomUUID(), timestamp = new Date().toISOString()
  await env.DB.prepare("INSERT INTO workspaces(id,name,time_zone,sending_window_start,sending_window_end,created_at,updated_at) VALUES (?,'Foreign workspace','UTC','09:00','17:00',?,?)").bind(workspace, timestamp, timestamp).run()
  await env.DB.prepare('INSERT INTO form_themes(id,workspace_id,name,appearance_json) VALUES (?,?,?,?)').bind(foreign, workspace, 'Foreign theme', JSON.stringify(design)).run()
  expect((await f.call(`${library}/${foreign}`)).status).toBe(404)
  expect((await f.call(`${library}/${foreign}/image`)).status).toBe(404)
  expect((await f.save({ ...f.settings, themeId: foreign })).status).toBe(404)
  expect((await f.save({ ...f.settings, themeId: id, themeSnapshot: design })).status).toBe(400)
  expect((await f.save({ ...f.settings, themeId: id })).status).toBe(200)
  expect((await f.call(`${library}/${id}`, undefined, { method: 'DELETE' })).status).toBe(400)
  const draftImage = await f.call(`${library}/${id}/image`)
  expect(draftImage.status).toBe(200)
  expect(draftImage.headers.get('Access-Control-Allow-Origin')).toBeNull()

  const refused = await f.publish()
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ details: expect.arrayContaining([
    expect.objectContaining({ reason: expect.stringMatching(/Question screen: Button text and button has 2\.01:1 contrast/) }),
  ]) })
  const { revision } = await f.read()
  expect((await f.call(`/api/public/brand/themes/${revision.id}/image`, undefined, { auth: false })).status).toBe(404)

  expect((await edit(0)).status).toBe(200)
  expect((await edit(0)).status).toBe(409)
  const first = await f.publish()
  expect(first.status, await first.clone().text()).toBe(201)
  const readPublic = async () => {
    const response = await f.call(`/api/public/flows/${f.slug}`, undefined, { auth: false })
    expect(response.status).toBe(200)
    return response.json<PublicFlow>()
  }
  const live = await readPublic()
  expect(live.revision.id).toBe(revision.id)
  expect(live.formSettings?.themeSnapshot).toMatchObject({ button: '#18345c', image: { mime: 'image/png' } })
  const publicImage = await f.call(`/api/public/brand/themes/${revision.id}/image`, undefined, { auth: false })
  expect(publicImage.status).toBe(200)
  expect(publicImage.headers.get('Content-Disposition')).toBe('attachment')
  expect(await publicImage.arrayBuffer()).toEqual(Uint8Array.from(atob(image.base64), c => c.charCodeAt(0)).buffer)

  // A persisted reference must still belong to the row's workspace.
  const appearance = live.formSettings!.themeSnapshot!
  const foreignKey = `themes/${workspace}/${foreign}/${appearance.image!.key.split('/').at(-1)}`
  await env.FORM_ASSETS.put(foreignKey, Uint8Array.from(atob(image.base64), c => c.charCodeAt(0)), {
    httpMetadata: { contentType: image.mime }, customMetadata: { workspaceId: workspace, flowId: foreign, mime: image.mime },
  })
  await env.DB.prepare("UPDATE flow_revisions SET form_settings_json=json_set(form_settings_json,'$.themeSnapshot.image.key',?) WHERE id=?").bind(foreignKey, revision.id).run()
  expect((await f.call(`/api/public/brand/themes/${revision.id}/image`, undefined, { auth: false })).status).toBe(404)
  await env.DB.prepare("UPDATE flow_revisions SET form_settings_json=json_set(form_settings_json,'$.themeSnapshot.image.key',?) WHERE id=?").bind(appearance.image!.key, revision.id).run()
  await env.FORM_ASSETS.delete(foreignKey)

  const exported = await f.call('/api/app/backup/export', {})
  expect(exported.status, await exported.clone().text()).toBe(200)
  const archive = await exported.json<BackupArchive>()
  expect(archive.payload.objects).toContainEqual({
    bucket: 'FORM_ASSETS', key: live.formSettings?.themeSnapshot?.image?.key, mime: 'image/png',
    customMetadata: { workspaceId: f.workspace, flowId: id, mime: 'image/png' }, data: image.base64,
  })
  expect((await f.call('/api/app/backup/check', archive)).status).toBe(200)
  expect((await f.read()).flow.hasUnpublishedChanges).toBe(false)
  expect((await edit(1, { button: '#572419' }, true)).status).toBe(200)
  expect((await f.read()).flow.hasUnpublishedChanges).toBe(true)
  expect((await readPublic()).formSettings?.themeSnapshot).toEqual(live.formSettings?.themeSnapshot)

  const response = await f.call(f.base + '/templates', { name: 'Campaign template', source: 'published', expectedVersion: (await f.read()).flow.draftVersion })
  expect(response.status).toBe(201)
  const template = await response.json<{ id: string }>()
  const fromTemplate = await f.call(`/api/app/templates/${template.id}/flows`, { title: 'Campaign copy', slug: `copy-${crypto.randomUUID()}` })
  expect(fromTemplate.status).toBe(201)
  const copy = await fromTemplate.json<{ id: string }>()
  const copied = await (await f.call(`/api/app/flows/${copy.id}/draft`)).json<BuilderDraft>()
  expect(copied.formSettings).toMatchObject({ themeId: id })
  expect(copied.formSettings).not.toHaveProperty('themeSnapshot')
  expect(await (await f.call(library)).json<ThemeEntry[]>()).toEqual([
    expect.objectContaining({ id, forms: [{ id: copy.id, title: 'Campaign copy' }, { id: f.id, title: 'Customer feedback' }], templates: ['Campaign template'] }),
  ])

  expect((await f.publish()).status).toBe(201)
  const next = await readPublic()
  expect(next.revision.id).not.toBe(live.revision.id)
  expect(next.formSettings?.themeSnapshot?.button).toBe('#572419')
  expect(next.formSettings?.themeSnapshot).not.toHaveProperty('image')
  expect((await f.call(`/api/public/brand/themes/${next.revision.id}/image`, undefined, { auth: false })).status).toBe(404)
  expect((await f.call(`/api/public/brand/themes/${live.revision.id}/image`, undefined, { auth: false })).status).toBe(200)
  expect((await f.read()).flow.hasUnpublishedChanges).toBe(false)

  const duplication = await f.call(`${library}/${id}/duplicate`, { name: 'Spare theme' })
  expect(duplication.status).toBe(201)
  const spare = await duplication.json<{ id: string }>()
  expect((await f.call(`${library}/${spare.id}`, undefined, { method: 'DELETE' })).status).toBe(204)
  const deletion = await env.DB.prepare("SELECT actor_operator_id AS actor FROM audit_entries WHERE kind='theme.deleted' AND subject_id=?").bind(spare.id).first()
  expect(deletion).toEqual({ actor: f.operatorId })

  const { themeId: _choice, ...copySettings } = copied.formSettings!
  expect((await f.call(`/api/app/flows/${copy.id}/draft/settings`, { expectedVersion: copied.flow.draftVersion, settings: copySettings }, { method: 'PUT' })).status).toBe(200)
  expect((await f.save(f.settings)).status).toBe(200)
  expect((await f.call(`${library}/${id}`, undefined, { method: 'DELETE' })).status).toBe(400)
  expect((await f.publish()).status).toBe(201)
  expect((await f.call(`${library}/${id}`, undefined, { method: 'DELETE' })).status).toBe(400)
  expect((await f.call(`/api/app/templates/${template.id}`, undefined, { method: 'DELETE' })).status).toBe(204)
  expect((await f.call(`${library}/${id}`, undefined, { method: 'DELETE' })).status).toBe(204)
  expect((await f.call(`/api/public/brand/themes/${live.revision.id}/image`, undefined, { auth: false })).status).toBe(200)
})
