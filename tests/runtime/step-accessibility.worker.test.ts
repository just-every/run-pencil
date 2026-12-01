import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft, PublicFlow } from '../../src/core/app/api'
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
  expect((await f.save({ ...f.settings, linkPreview: { image: previewImage } })).status).toBe(200)
  const image = (await f.read()).formSettings!.linkPreview!.image!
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
})
