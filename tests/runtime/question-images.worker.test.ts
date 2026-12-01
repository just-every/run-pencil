import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import type { BuilderDraft, PublicFlow } from '../../src/core/app/api'
import { decodeLogo } from '../../src/core/features/brand/logo'
import type { BackupArchive } from '../../src/core/features/backup/model'
import { draftQuestionImageUrl, questionImageLimits, type QuestionImageAsset } from '../../src/core/shared/questionImages'
import { contract } from '../../src/test/contract'
import manifest from '../../seed.json'
import type { ImportInput } from '../../src/core/features/importing/model'
import { googleHttp } from './google-import-http'
import { previewFixture, previewImage } from './link-preview-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

async function admitAndRestoreQuestionMedia() {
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
  const otherPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const questionUpload = await f.call(uploadPath, decodeLogo(otherPng).buffer as ArrayBuffer, png)
  expect(questionUpload.status).toBe(201)
  const questionImage = { ...await questionUpload.json() as QuestionImageAsset, alt: 'The question illustration' }
  const choices = [{ label: 'Illustrated', value: 'illustrated', image }, { label: 'Plain', value: 'plain' }]
  const before = await f.read()
  expect((await save({ questionSettings: { image: { ...image, key: 'https://another.example/image.png' } } })).status).toBe(400)
  expect((await save({ questionSettings: { image: { ...image, key: image.key.replace(f.workspace, other.workspace) } } })).status).toBe(400)
  expect((await save({ questionType: 'dropdown', choices })).status).toBe(400)
  expect(await f.read()).toEqual(before)
  const configured = await save({ questionType: 'single_choice', choices, questionSettings: { image: questionImage } })
  expect(configured.status, await configured.clone().text()).toBe(200)
  expect((await f.call(f.base + '/access', { expectedVersion: (await f.read()).flow.draftVersion, rule: {
    mode: 'password', password: 'synthetic-image-password',
  } }, { method: 'PUT' })).status).toBe(200)
  const beforeMissing = await f.read()
  await env.FORM_ASSETS.delete(asset.key)
  const missing = await f.publish()
  expect(missing.status).toBe(400)
  expect(await missing.json()).toMatchObject({ details: [{
    stepId: beforeMissing.choices[0].stepId, reason: 'Image for choice “Illustrated” is missing from storage. Upload it again or remove it.',
  }] })
  expect(await f.read()).toEqual(beforeMissing)
  expect((await f.call(uploadPath, bytes, png)).status).toBe(201)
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
  const graph = await opened()
  expect(graph.headers.get('cache-control')).toBe('private, no-store')
  const flow = await graph.json() as PublicFlow
  expect(Object.keys(flow.questionImageUrls!).sort()).toEqual([asset.key, questionImage.key].sort())
  const url = new URL(flow.questionImageUrls![asset.key], 'http://localhost')
  const response = await f.call(url.pathname + url.search, undefined, { auth: false })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/png')
  expect(response.headers.get('content-disposition')).toBe('attachment')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(await response.arrayBuffer()).toEqual(bytes)

  // Image traffic from a shared address cannot prevent a respondent loading the form.
  const headers = { 'CF-Connecting-IP': '198.19.0.15', 'X-Pencil-Access': accessToken }
  const imagePath = url.pathname + url.search
  for (let i = 0; i < manifest.limits.publicRateLimits.requestsPerIpPerMinute + 1; i++) {
    const imageResponse = await f.call(imagePath, undefined, { auth: false, headers })
    expect(imageResponse.status).toBe(200)
    expect(await imageResponse.arrayBuffer()).toEqual(bytes)
  }
  expect((await f.call(publicPath, undefined, { auth: false, headers })).status).toBe(200)
  url.searchParams.set('expires', String(Number(url.searchParams.get('expires')) + 1000))
  expect((await f.call(url.pathname + url.search, undefined, { auth: false })).status).toBe(404)

  const draft = await f.read()
  const option = draft.choices.find(choice => choice.label === 'Illustrated')!
  expect(option.image).toEqual(image)
  const getCopy = async (response: Response) => {
    expect(response.status, await response.clone().text()).toBe(201)
    const { id } = await response.json() as { id: string }
    const copy = await (await f.call(`/api/app/flows/${id}/draft`)).json() as BuilderDraft
    expect(copy.steps.find(step => step.kind === 'question')?.questionSettings?.image).toEqual(questionImage)
    const copiedChoice = copy.choices.find(choice => choice.label === option.label)!
    expect(copiedChoice.id).not.toBe(option.id)
    expect(copiedChoice.image).toEqual(image)
  }
  await getCopy(await f.call(f.base + '/duplicate', { title: 'Copy of the form', slug: f.slug + '-copy' }))
  const template = await f.call(f.base + '/templates', { name: 'Illustrated form', source: 'draft', expectedVersion: draft.flow.draftVersion })
  expect(template.status).toBe(201)
  const { id: templateId } = await template.json() as { id: string }
  await getCopy(await f.call(`/api/app/templates/${templateId}/flows`, { title: 'From a template', slug: f.slug + '-template' }))

  expect((await save({ choices: draft.choices.map(choice => ({ ...choice, image: null })) })).status).toBe(200)
  const edited = await f.read()
  expect(edited.flow.hasUnpublishedChanges).toBe(true)
  expect(edited.choices.find(choice => choice.id === option.id)?.image).toBeUndefined()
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
}

async function reviewOmittedImportedMedia() {
  const f = await googleHttp()
  const external = 'https://images.example.test/synthetic.png'
  const typeformImage = { type: 'image', href: external }
  const googleImage = { contentUri: external, altText: 'Source artwork' }
  const cases: Array<{ input: ImportInput; omitted: string[] }> = [
    {
      input: { source: 'typeform', csv: '', definition: JSON.stringify({ title: 'Typeform images', fields: [{
        ref: 'image-choice', title: 'Pick an illustration', type: 'picture_choice', attachment: typeformImage,
        properties: { choices: [{ ref: 'first', label: 'Artwork', attachment: typeformImage }, { ref: 'second', label: 'Plain' }] },
      }] }) },
      omitted: ['/fields/0/attachment', '/fields/0/properties/choices/0/attachment'],
    },
    {
      input: { source: 'google-forms', csv: '', definition: JSON.stringify({ info: { title: 'Google images' }, items: [{
        itemId: 'illustration-item', title: 'Pick an illustration', questionItem: { image: googleImage, question: {
          questionId: 'image-choice', choiceQuestion: { type: 'RADIO', options: [{ value: 'Artwork', image: googleImage }, { value: 'Plain' }] },
        } },
      }] }) },
      omitted: ['/items/0/questionItem/image', '/items/0/questionItem/question/choiceQuestion/options/0/image'],
    },
  ]
  for (const { input, omitted } of cases) {
    const reviewed = await f.review(input)
    for (const location of omitted) expect(reviewed.report).toContainEqual(expect.objectContaining({ location, state: 'unsupported' }))
    await f.commit(input, reviewed)
    const draft = await (await f.call(`/api/app/flows/${reviewed.flowId}/draft`)).json() as BuilderDraft
    expect(draft.choices.map(choice => choice.label)).toEqual(['Artwork', 'Plain'])
    expect(JSON.stringify(draft)).not.toContain(external)
  }
}

contract(['FIELD-005', 'BASE-DATA-001', 'IMPORT-001'], 'question media obeys workspace and respondent admission, stays with each revision and travels in backups', async () => {
  await admitAndRestoreQuestionMedia()
  await reviewOmittedImportedMedia()
}, 60_000)
