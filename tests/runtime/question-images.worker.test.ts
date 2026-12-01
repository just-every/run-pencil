import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import type { PublicFlow } from '../../src/core/app/api'
import { decodeLogo } from '../../src/core/features/brand/logo'
import type { BackupArchive } from '../../src/core/features/backup/model'
import { draftQuestionImageUrl, questionImageLimits, type QuestionImageAsset } from '../../src/core/shared/questionImages'
import { contract } from '../../src/test/contract'
import { googleHttp } from './google-import-http'
import { previewFixture, previewImage } from './link-preview-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

contract(['FIELD-005', 'BASE-DATA-001'], 'question media obeys workspace and respondent admission, stays with each revision and travels in backups', async () => {
  const f = await previewFixture()
  const other = await googleHttp()
  const uploadPath = f.base + '/question-images'
  const bytes = decodeLogo(previewImage.base64).buffer as ArrayBuffer
  const png = { contentType: 'image/png' }
  expect((await f.call(uploadPath, bytes, { ...png, auth: false })).status).toBe(401)
  expect((await other.call(uploadPath, bytes, png)).status).toBe(404)
  expect((await f.call(uploadPath, bytes, { ...png, origin: 'https://another.example' })).status).toBe(403)
  expect((await f.call(uploadPath, bytes, { contentType: 'image/jpeg' })).status).toBe(400)
  expect((await f.call(uploadPath, bytes, { contentType: 'image/svg+xml' })).status).toBe(400)
  expect((await f.call(uploadPath, new ArrayBuffer(questionImageLimits.bytes + 1), png)).status).toBe(413)
  const upload = await f.call(uploadPath, bytes, png)
  expect(upload.status, await upload.clone().text()).toBe(201)
  const asset = await upload.json() as QuestionImageAsset
  const draftUrl = draftQuestionImageUrl(asset.key)
  expect((await f.call(draftUrl, undefined, { auth: false })).status).toBe(401)
  expect((await other.call(draftUrl)).status).toBe(404)
  expect(await (await f.call(draftUrl)).arrayBuffer()).toEqual(bytes)

  const save = async (data: Record<string, unknown>) => {
    const draft = await f.read()
    const { id, prompt, required } = draft.steps.find(step => step.kind === 'question')!
    return f.call(f.base + '/draft', { stepId: id, prompt, required, expectedVersion: draft.flow.draftVersion, ...data }, { method: 'PUT' })
  }
  const image = { ...asset, alt: 'The answer illustration' }
  const choices = [{ label: 'Illustrated', value: 'illustrated', image }, { label: 'Plain', value: 'plain' }]
  const before = await f.read()
  expect((await save({ questionSettings: { image: { ...image, key: 'https://another.example/image.png' } } })).status).toBe(400)
  expect((await save({ questionSettings: { image: { ...image, key: image.key.replace(f.workspace, other.workspace) } } })).status).toBe(400)
  expect((await save({ questionType: 'dropdown', choices })).status).toBe(400)
  expect(await f.read()).toEqual(before)
  const configured = await save({ questionType: 'single_choice', choices })
  expect(configured.status, await configured.clone().text()).toBe(200)
  expect((await f.call(f.base + '/access', { expectedVersion: (await f.read()).flow.draftVersion, rule: {
    mode: 'password', password: 'synthetic-image-password',
  } }, { method: 'PUT' })).status).toBe(200)
  const publication = await f.publish()
  expect(publication.status, await publication.clone().text()).toBe(201)
  const { revision } = await publication.json() as { revision: { id: string } }
  const publicPath = `/api/public/flows/${f.slug}`
  const gate = await f.call(publicPath, undefined, { auth: false })
  expect(gate.status).toBe(403)
  expect(await gate.text()).not.toContain(asset.key)
  const grant = await f.call(publicPath + '/access', { revisionId: revision.id, password: 'synthetic-image-password' }, { auth: false })
  expect(grant.status, await grant.clone().text()).toBe(200)
  const { accessToken } = await grant.json() as { accessToken: string }
  const opened = () => f.call(publicPath, undefined, { auth: false, headers: { 'X-Pencil-Access': accessToken } })
  const flow = await (await opened()).json() as PublicFlow
  const url = new URL(flow.questionImageUrls![asset.key], 'http://localhost')
  const response = await f.call(url.pathname + url.search, undefined, { auth: false })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/png')
  expect(response.headers.get('content-disposition')).toBe('attachment')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(await response.arrayBuffer()).toEqual(bytes)
  url.searchParams.set('expires', String(Number(url.searchParams.get('expires')) + 1000))
  expect((await f.call(url.pathname + url.search, undefined, { auth: false })).status).toBe(404)

  const draft = await f.read()
  const option = draft.choices.find(choice => choice.label === 'Illustrated')!
  expect(option.image).toEqual(image)
  expect((await save({ choices: draft.choices.map(choice => ({ ...choice, image: null })) })).status).toBe(200)
  expect((await f.read()).choices.find(choice => choice.id === option.id)?.image).toBeUndefined()
  expect((await (await opened()).json() as PublicFlow).choices.find(choice => choice.id === option.id)?.image).toEqual(image)

  const backup = await f.call('/api/app/backup/export', {})
  expect(backup.status, backup.ok ? undefined : await backup.clone().text()).toBe(200)
  const archive = await backup.json() as BackupArchive
  const object = archive.payload.objects!.find(object => object.key === asset.key)!
  expect(object.data).toBe(previewImage.base64)
  expect((await f.call('/api/app/backup/check', archive)).status).toBe(200)
  try {
    await env.FORM_ASSETS.delete(asset.key)
    expect((await f.call('/api/app/backup/export', {})).status).toBe(400)
  } finally {
    await env.FORM_ASSETS.put(asset.key, bytes, { httpMetadata: { contentType: asset.mime }, customMetadata: object.customMetadata })
  }
})
