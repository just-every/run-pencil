import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft, PublicFlow } from '../../src/core/app/api'
import { decodeLogo } from '../../src/core/features/brand/logo'
import { previewFixture, previewImage } from './link-preview-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

contract('A11Y-002', 'reports both accessibility blockers by stable step ID and keeps the published revision unchanged', async () => {
  const f = await previewFixture()
  const prior = await f.publish()
  expect(prior.status).toBe(201)
  const publicFlow = async () => await (await f.call(`/api/public/flows/${f.slug}`, undefined, { auth: false })).json() as PublicFlow
  const live = await publicFlow()
  const [welcome, question, completion] = (await f.read()).steps
  expect((await f.call(f.base + '/draft/steps', {
    expectedVersion: (await f.read()).flow.draftVersion,
    step: { kind: 'question', questionType: 'short_text', prompt: 'Any other feedback?', nextStepId: completion.id },
  })).status).toBe(201)
  const accentStep = (await f.read()).steps.find(step => step.prompt === 'Any other feedback?')!
  const upload = new Blob([Uint8Array.from(decodeLogo(previewImage.base64))], { type: previewImage.mime })
  expect((await f.call(f.base + '/question-image', upload, { auth: false, method: 'PUT' })).status).toBe(401)
  const uploaded = await f.call(f.base + '/question-image', upload, { method: 'PUT' })
  expect(uploaded.status).toBe(201)
  const image = { ...await uploaded.json() as { key: string; mime: string }, alt: previewImage.alt }
  const saveStep = async (step: BuilderDraft['steps'][number], questionSettings: Record<string, unknown>, nextStepId = step.nextStepId) =>
    f.call(f.base + '/draft', {
      expectedVersion: (await f.read()).flow.draftVersion, stepId: step.id, prompt: step.prompt,
      required: step.required, nextStepId, questionSettings,
    }, { method: 'PUT' })
  expect(welcome.nextStepId).toBe(question.id)
  expect((await saveStep(question, { image: { ...image, alt: '   ' } }, accentStep.id)).status).toBe(200)
  expect((await saveStep(accentStep, { promptAccent: '#b7b7b7' })).status).toBe(200)

  const draft = await f.read()
  const rows = async () => (await env.DB.prepare('SELECT * FROM flow_revisions WHERE flow_id=? ORDER BY number').bind(f.id).all()).results
  const before = await rows()
  const refused = await f.publish()
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({
    error: 'VALIDATION_ERROR',
    details: [
      { stepId: question.id, reason: 'Add alt text that describes the question image.' },
      { stepId: accentStep.id, reason: 'Question text against white has 2.01:1 contrast. Choose an accent with at least 4.5:1 contrast.' },
    ],
  })
  expect(await f.read()).toEqual(draft)
  expect(await rows()).toEqual(before)
  expect(await publicFlow()).toEqual(live)
  const imagePath = (revisionId: string) => `/api/public/flows/${f.slug}/question-image/${revisionId}/${question.id}`
  expect((await f.call(imagePath(draft.revision.id), undefined, { auth: false })).status).toBe(404)

  const other = await previewFixture()
  const foreign = (await other.read()).steps.find(step => step.kind === 'question')!
  expect((await other.call(other.base + '/draft', {
    expectedVersion: (await other.read()).flow.draftVersion, stepId: foreign.id, prompt: foreign.prompt,
    required: foreign.required, questionSettings: { image },
  }, { method: 'PUT' })).status).toBe(400)

  expect((await saveStep(question, { image }, accentStep.id)).status).toBe(200)
  expect((await saveStep(accentStep, { promptAccent: '#183048' })).status).toBe(200)
  expect((await f.publish()).status).toBe(201)
  const published = await publicFlow()
  expect(published.revision.id).toBe(draft.revision.id)
  expect(published.steps.find(step => step.id === question.id)?.questionSettings).toMatchObject({ image })
  const publishedImage = await f.call(imagePath(published.revision.id), undefined, { auth: false })
  expect(publishedImage.status).toBe(200)
  expect(publishedImage.headers.get('content-type')).toBe('image/png')
  expect(publishedImage.headers.get('content-disposition')).toBe('attachment')
  expect(new Uint8Array(await publishedImage.arrayBuffer())).toEqual(decodeLogo(previewImage.base64))

  const session = await f.call(`/api/public/flows/${f.slug}/sessions`, { source: 'direct', deviceClass: 'desktop' }, { auth: false })
  expect(session.status).toBe(201)
  const { sessionId, sessionToken } = await session.json() as { sessionId: string; sessionToken: string }
  const sessionHeaders = { 'x-pencil-response-session': sessionId, 'x-pencil-response-proof': sessionToken }
  const password = 'Synthetic respondent password'
  const restricted = await f.call(f.base + '/access', {
    expectedVersion: (await f.read()).flow.draftVersion, rule: { mode: 'password', password },
  }, { method: 'PUT' })
  expect(restricted.status).toBe(200)
  const publishedRestricted = await f.publish()
  expect(publishedRestricted.status).toBe(201)
  const { revision } = await publishedRestricted.json() as { revision: { id: string } }
  expect((await f.call(imagePath(published.revision.id), undefined, { auth: false })).status).toBe(404)
  const retained = await f.call(imagePath(published.revision.id), undefined, { auth: false, headers: sessionHeaders })
  expect(retained.status).toBe(200)
  expect(new Uint8Array(await retained.arrayBuffer())).toEqual(decodeLogo(previewImage.base64))
  expect((await f.call(imagePath(revision.id), undefined, { auth: false })).status).toBe(403)
  expect((await f.call(imagePath(revision.id), undefined, { auth: false, headers: sessionHeaders })).status).toBe(403)
  const unlocked = await f.call(`/api/public/flows/${f.slug}/access`, { revisionId: revision.id, password }, { auth: false })
  expect(unlocked.status).toBe(200)
  const { accessToken } = await unlocked.json() as { accessToken: string }
  const preflight = await f.call(imagePath(revision.id), undefined, {
    auth: false, method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'GET' },
  })
  expect(preflight.status).toBe(204)
  expect(preflight.headers.get('access-control-allow-origin')).toBe('null')
  expect(preflight.headers.get('access-control-allow-headers')).toContain('X-Pencil-Response-Proof')
  const authorized = await f.call(imagePath(revision.id), undefined, { auth: false, headers: { Origin: 'null', 'x-pencil-access': accessToken } })
  expect(authorized.status).toBe(200)
  expect(authorized.headers.get('access-control-allow-origin')).toBe('null')
  expect(authorized.headers.get('vary')).toBe('Origin')
  expect(new Uint8Array(await authorized.arrayBuffer())).toEqual(decodeLogo(previewImage.base64))
})

contract(['A11Y-002', 'TMPL-002'], 'duplicates and templates keep their own question image bytes and alt text', async () => {
  const f = await previewFixture()
  const bytes = decodeLogo(previewImage.base64)
  const uploaded = await f.call(f.base + '/question-image', new Blob([Uint8Array.from(bytes)], { type: previewImage.mime }), { method: 'PUT' })
  expect(uploaded.status).toBe(201)
  const image = { ...await uploaded.json() as { key: string; mime: string }, alt: previewImage.alt }
  const draft = await f.read()
  const question = draft.steps.find(step => step.kind === 'question')!
  const settings = { image, promptAccent: '#183048' }
  expect((await f.call(f.base + '/draft', {
    expectedVersion: draft.flow.draftVersion, stepId: question.id, prompt: question.prompt,
    required: question.required, questionSettings: settings,
  }, { method: 'PUT' })).status).toBe(200)

  const duplicate = await f.call(f.base + '/duplicate', { title: 'Image duplicate', slug: `dup-${f.slug}` })
  expect(duplicate.status).toBe(201)
  const template = await f.call(f.base + '/templates', { name: 'Image template', source: 'draft', expectedVersion: (await f.read()).flow.draftVersion })
  expect(template.status).toBe(201)
  const { id: templateId } = await template.json() as { id: string }
  const storedTemplate = await env.DB.prepare('SELECT structure_json AS structure FROM team_templates WHERE id=?').bind(templateId).first<{ structure: string }>()
  expect(storedTemplate?.structure).not.toContain(f.id)

  // The source asset is no longer present. Each independent copy must still serve its own bytes.
  await env.FORM_ASSETS.delete(image.key)
  const fromTemplate = await f.call(`/api/app/templates/${templateId}/flows`, { title: 'From image template', slug: `tpl-${f.slug}` })
  expect(fromTemplate.status).toBe(201)
  for (const created of [duplicate, fromTemplate]) {
    const { id, slug } = await created.json() as { id: string; slug: string }
    const base = `/api/app/flows/${id}`
    const copiedDraft = await (await f.call(base + '/draft')).json() as BuilderDraft
    const step = copiedDraft.steps.find(step => step.kind === 'question')!
    expect(step.id).not.toBe(question.id)
    expect(step.questionSettings).toEqual({
      ...settings, image: { ...image, key: image.key.replace('/' + f.id + '/', '/' + id + '/') },
    })
    const publish = await f.call(base + '/publish', { expectedVersion: copiedDraft.flow.draftVersion })
    expect(publish.status).toBe(201)
    const result = await f.call(`/api/public/flows/${slug}/question-image/${copiedDraft.revision.id}/${step.id}`, undefined, { auth: false })
    expect(result.status).toBe(200)
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes)
  }
})
