import { applyD1Migrations, createScheduledController, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft } from '../../src/core/app/api'
import { digest, type BackupArchive } from '../../src/core/features/backup/model'
import { cleanupAttachments } from '../../src/core/features/responses'
import worker from '../../src/core/app/worker'
import { googleHttp } from './google-import-http'
import { executableHeader, sampleJpeg, samplePdf } from '../file-upload-fixtures'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

async function admitAndRestoreAttachments() {
  const owner = await googleHttp()
  const slug = 'upload-' + crypto.randomUUID()
  const created = await owner.call('/api/app/flows', { title: 'Upload documents', slug })
  expect(created.status).toBe(201)
  const { id: flowId } = await created.json() as { id: string }
  const form = `/api/app/flows/${flowId}`
  const publicForm = `/api/public/flows/${slug}`
  const draft = async () => await (await owner.call(form + '/draft')).json() as BuilderDraft
  const add = async (step: unknown) => owner.call(form + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step })
  expect((await add({ kind: 'question', questionType: 'email', prompt: 'Email for this request' })).status).toBe(201)
  const question = { kind: 'question', questionType: 'file_upload', prompt: 'Attach documents', required: false }
  const upload = { maxFiles: 2, maxBytes: 1024, mimeTypes: ['application/pdf', 'image/jpeg'] }
  expect((await add({ ...question, questionSettings: { upload: { ...upload, mimeTypes: ['application/octet-stream'] } } })).status).toBe(400)
  expect((await add({ ...question, questionSettings: { upload } })).status).toBe(201)
  expect((await add({ kind: 'completion', questionType: null, prompt: 'Received without files' })).status).toBe(201)
  expect((await add({ kind: 'completion', questionType: null, prompt: 'Received with files' })).status).toBe(201)
  const current = await draft()
  const [emailStep, uploadStep, withoutFiles, withFiles] = current.steps
  const stepId = uploadStep.id
  const branch = await owner.call(form + '/draft/branches', { expectedVersion: current.flow.draftVersion, rules: [{
    sourceStepId: stepId, predicateKind: 'equals', expectedValue: null, destinationStepId: withFiles.id, position: 0,
    condition: { kind: 'test', stepId, operator: 'is_answered' },
  }] }, { method: 'PUT' })
  expect(branch.status).toBe(200)
  const published = await owner.call(form + '/publish', { expectedVersion: (await draft()).flow.draftVersion })
  expect(published.status, await published.clone().text()).toBe(201)

  const start = async () => {
    const response = await owner.call(publicForm + '/sessions', { deviceClass: 'desktop' }, { auth: false })
    expect(response.status).toBe(201)
    const { sessionId, sessionToken, loadTime } = await response.json() as { sessionId: string; sessionToken: string; loadTime: string }
    return { sessionId, sessionToken, loadTime, idempotencyKey: crypto.randomUUID() }
  }
  let metadata = await start()
  const identifier = 'attachment-subject@example.test'
  const submit = (files: Array<{ name: string; mime: string; bytes: Uint8Array<ArrayBuffer> }>, options: { step?: string; count?: number } = {}) => {
    const body = new FormData()
    body.set('response', JSON.stringify({ ...metadata, answers: [{ stepId: emailStep.id, value: identifier }, { stepId, value: options.count ?? files.length }] }))
    for (const { name, mime, bytes } of files) body.append('file:' + (options.step ?? stepId), new File([bytes], name, { type: mime }))
    return owner.call(publicForm + '/responses/upload', body, { auth: false })
  }
  const pdf = { name: 'invoice.pdf', mime: 'application/pdf', bytes: new Uint8Array(samplePdf()) }
  const jpeg = { name: 'photo.jpg', mime: 'image/jpeg', bytes: new Uint8Array(sampleJpeg) }
  const savedKeys = async () => (await env.FORM_ASSETS.list({ prefix: `uploads/${owner.workspace}/${flowId}/` })).objects.map(object => object.key)
  const initialTime = Date.now()
  vi.setSystemTime(initialTime + 4000)
  try {
    expect((await owner.call(publicForm + '/responses', { ...metadata, answers: [{ stepId, value: 1 }] }, { auth: false })).status).toBe(400)
    for (const rejected of [
      await submit([{ ...pdf, bytes: new Uint8Array(executableHeader) }]),
      await submit([{ ...pdf, mime: 'application/octet-stream' }]),
      await submit([{ ...pdf, bytes: new Uint8Array(1025).fill(1) }]),
      await submit([pdf], { step: 'unrelated-step' }),
      await submit([pdf, jpeg, jpeg]),
    ]) expect(rejected.status).toBe(400)
    expect(await savedKeys()).toEqual([])
    const accepted = await submit([pdf, jpeg])
    expect(accepted.status, await accepted.clone().text()).toBe(201)
    const { responseId, completionStepId } = await accepted.json() as { responseId: string; completionStepId: string }
    expect(completionStepId).toBe(withFiles.id)
    expect(await (await submit([pdf, jpeg])).json()).toMatchObject({ idempotent: true, responseId })
    const keys = await savedKeys()
    expect(keys).toHaveLength(2)
    const submission = `${form}/submissions/${responseId}`
    const detail = await (await owner.call(submission)).json() as { attachments: Array<{ id: string; name: string }> }
    expect(detail.attachments.map(file => file.name)).toEqual(['invoice.pdf', 'photo.jpg'])

    const link = `${submission}/attachments/${detail.attachments[0].id}/link`
    const otherCompany = await googleHttp()
    expect((await owner.call(link, undefined, { auth: false })).status).toBe(401)
    expect((await otherCompany.call(link)).status).toBe(404)
    const redirect = await owner.call(link)
    expect(redirect.status).toBe(302)
    const signed = redirect.headers.get('location')!
    const download = await owner.call(signed)
    expect(download.status).toBe(200)
    expect(download.headers.get('x-content-type-options')).toBe('nosniff')
    expect(download.headers.get('content-type')).toBe(pdf.mime)
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(pdf.bytes)
    expect((await (await googleHttp(owner.workspace)).call(signed)).status).toBe(404)

    const exported = await owner.call('/api/app/backup/export', {})
    expect(exported.status, await exported.clone().text()).toBe(200)
    const backup = await exported.json() as BackupArchive
    const files = backup.payload.objects?.filter(object => keys.includes(object.key)) ?? []
    expect(files.map(file => file.data).sort()).toEqual([samplePdf().toString('base64'), sampleJpeg.toString('base64')].sort())
    expect((await owner.call('/api/app/backup/check', backup)).status).toBe(200)
    const mismatched = structuredClone(backup)
    const foreign = mismatched.payload.objects!.find(object => object.key === keys[0])!
    const previousKey = foreign.key
    foreign.key = foreign.key.replace(`uploads/${owner.workspace}/`, `uploads/${otherCompany.workspace}/`)
    foreign.customMetadata.workspaceId = otherCompany.workspace
    mismatched.payload.objects!.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    const attachmentRows = mismatched.payload.tables.find(table => table.name === 'response_attachments')!
    const keyColumn = attachmentRows.columns.indexOf('object_key')
    for (const row of attachmentRows.rows) {
      const cell = row[keyColumn]
      if (cell.type === 'text' && cell.value === previousKey) cell.value = foreign.key
    }
    mismatched.sha256 = await digest(mismatched.payload)
    expect((await owner.call('/api/app/backup/check', mismatched)).status).toBe(400)
    backup.payload.objects = backup.payload.objects!.filter(object => object.key !== keys[0])
    backup.sha256 = await digest(backup.payload)
    expect((await owner.call('/api/app/backup/check', backup)).status).toBe(400)

    const portable = await owner.call('/api/app/privacy/export', { identifier })
    expect(portable.status).toBe(200)
    expect(await portable.json()).toMatchObject({ attachments: [
      { responseId, stepId, name: pdf.name, mime: pdf.mime, data: samplePdf().toString('base64') },
      { responseId, stepId, name: jpeg.name, mime: jpeg.mime, data: sampleJpeg.toString('base64') },
    ] })

    vi.setSystemTime(initialTime + 65_000)
    expect((await owner.call(signed)).status).toBe(404)
    const currentLink = (await owner.call(link)).headers.get('location')!
    expect((await owner.call(currentLink)).status).toBe(200)
    const erased = await owner.call('/api/app/responses/' + responseId, undefined, { method: 'DELETE' })
    expect(erased.status, await erased.text()).toBe(204)
    expect((await owner.call(currentLink)).status).toBe(404)
    for (const key of keys) expect(await env.FORM_ASSETS.head(key)).toBeNull()
    expect(await savedKeys()).toEqual([])

    const blank = await start()
    vi.setSystemTime(Date.now() + 4000)
    const skipped = await owner.call(publicForm + '/responses', { ...blank, answers: [] }, { auth: false })
    expect(skipped.status).toBe(201)
    expect(await skipped.json()).toMatchObject({ completionStepId: withoutFiles.id })
    expect(await savedKeys()).toEqual([])

    metadata = await start()
    const quarantined = await submit([jpeg])
    expect(quarantined.status).toBe(201)
    const isolated = await quarantined.json() as { responseId: string; disposition: string }
    expect(isolated.disposition).toBe('quarantined')
    const quarantinedSubmission = `${form}/submissions/${isolated.responseId}`
    expect((await owner.call(quarantinedSubmission)).status).toBe(404)
    expect(await savedKeys()).toHaveLength(1)
    expect((await owner.call('/api/app/responses/' + isolated.responseId + '/release', {})).status).toBe(204)
    const releasedFiles = await (await owner.call(quarantinedSubmission)).json() as typeof detail
    expect(releasedFiles.attachments.map(file => file.name)).toEqual([jpeg.name])
    const releasedLink = `${quarantinedSubmission}/attachments/${releasedFiles.attachments[0].id}/link`
    const privacyLink = (await owner.call(releasedLink)).headers.get('location')!
    expect((await owner.call(privacyLink)).status).toBe(200)
    const privacyErasure = await owner.call('/api/app/privacy/erase', { identifier, confirm: true })
    expect(privacyErasure.status).toBe(200)
    expect((await owner.call(privacyLink)).status).toBe(404)
    expect(await savedKeys()).toEqual([])

    metadata = await start()
    vi.setSystemTime(Date.now() + 4000)
    const retained = await submit([pdf])
    expect(retained.status).toBe(201)
    const [retainedKey] = await savedKeys()
    expect(retainedKey).toBeDefined()
    const day = 86_400_000
    const retainedAt = Date.now()
    await env.DB.prepare('UPDATE oa_sessions SET expires_at=? WHERE id=?').bind(retainedAt + 60 * day, owner.sessionId).run()
    const policy = (version: number, legalHold: boolean) => owner.call(form + '/retention',
      { days: 1, legalHold, version, confirmAutomaticDeletion: !legalHold }, { method: 'PUT' })
    const tick = async (at: number) => {
      vi.setSystemTime(at)
      await worker.scheduled(createScheduledController({ scheduledTime: at, cron: '* * * * *' }), env)
    }
    expect((await policy(0, true)).status).toBe(200)
    await tick(retainedAt + 9 * day)
    expect(await env.FORM_ASSETS.head(retainedKey)).not.toBeNull()
    const release = await policy(1, false)
    expect(release.status).toBe(200)
    const { notices } = await release.json() as { notices: { earliestDeletion: string } }
    const due = Date.parse(notices.earliestDeletion)
    expect(due).toBe(retainedAt + 16 * day)
    await tick(due - 1)
    expect(await env.FORM_ASSETS.head(retainedKey)).not.toBeNull()
    await tick(due)
    expect(await env.FORM_ASSETS.head(retainedKey)).toBeNull()
  } finally { vi.useRealTimers() }
}

async function clearErasedObjectsBeforeStaging() {
  const workspaceId = crypto.randomUUID()
  const prefix = `uploads/${workspaceId}/`
  const erased = Array.from({ length: 105 }, (_, index) => prefix + index)
  const stale = prefix + 'expired'
  const fresh = prefix + 'still-staging'
  const now = new Date().toISOString()

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO response_attachment_cleanup(object_key,workspace_id,response_id,ready_at,erased)
      SELECT value,?,'erased-response',?,1 FROM json_each(?)`).bind(workspaceId, now, JSON.stringify(erased)),
    env.DB.prepare(`INSERT INTO response_attachment_cleanup VALUES
      (?,?,'expired-response','2020-01-01T00:00:00.000Z',0),(?,?,'active-response','2099-01-01T00:00:00.000Z',0)`)
      .bind(stale, workspaceId, fresh, workspaceId),
  ])
  for (const key of [...erased, stale, fresh]) await env.FORM_ASSETS.put(key, 'Synthetic attachment')
  try {
    expect(await cleanupAttachments(env.DB, env.FORM_ASSETS, { now, erasedResponses: 6 })).toBe(106)
    expect((await env.FORM_ASSETS.list({ prefix })).objects.map(object => object.key)).toEqual([fresh])
    expect((await env.DB.prepare('SELECT object_key FROM response_attachment_cleanup WHERE workspace_id=?')
      .bind(workspaceId).all()).results).toEqual([{ object_key: fresh }])
  } finally {
    await env.FORM_ASSETS.delete([...erased, stale, fresh])
  }
}

contract(['FILE-001', 'DATA-001', 'DATA-002', 'GOV-003', 'GOV-006'], 'attachment admission, signed operator download, backup custody and R2 erasure', async () => {
  await admitAndRestoreAttachments()
  await clearErasedObjectsBeforeStaging()
}, 60_000)
