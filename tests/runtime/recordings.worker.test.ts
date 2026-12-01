import { applyD1Migrations, createScheduledController, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft, LedgerResponse } from '../../src/core/app/api'
import { runScheduledMaintenance } from '../../src/core/app/maintenance'
import type { BackupArchive } from '../../src/core/features/backup/model'
import { IntegrationConnections } from '../../src/core/platform/config/connections'
import { sealValue } from '../../src/core/platform/config/sealing'
import { createPencilPlatform } from '../../src/core/platform/runtime'
import { ai, aiBindings, answer, theme } from './analysis-fixture'
import { googleHttp } from './google-import-http'
import { recordingBytes } from './recording-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

contract(['FIELD-009'], 'validates recording custody and sends only opted-in released clips for transcription, then quotes the searchable transcript in analysis', async () => {
  await ai.reset()
  const owner = await googleHttp(undefined, aiBindings)
  const slug = 'recordings-' + crypto.randomUUID()
  const create = await owner.call('/api/app/flows', { title: 'Spoken feedback', slug })
  expect(create.status).toBe(201)
  const { id: flowId } = await create.json<{ id: string }>()
  const form = '/api/app/flows/' + flowId, publicForm = '/api/public/flows/' + slug
  const draft = async () => await (await owner.call(form + '/draft')).json<BuilderDraft>()
  const add = async (step: unknown) => owner.call(form + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step })
  const question = { kind: 'question', questionType: 'recording', required: false }
  const settings = { mode: 'audio', maxSeconds: 10, transcribe: true }
  expect((await add({ ...question, prompt: 'Invalid recording', questionSettings: { recording: { ...settings, maxSeconds: 0 } } })).status).toBe(400)
  for (const [prompt, recording] of [
    ['Describe the queue', settings],
    ['One short sound', { ...settings, maxSeconds: 1 }],
    ['Private clip without transcription', { ...settings, transcribe: false }],
  ] as const) {
    expect((await add({ ...question, prompt, questionSettings: { recording } })).status).toBe(201)
  }
  expect((await add({ kind: 'completion', questionType: null, prompt: 'Thank you' })).status).toBe(201)
  const current = await draft()
  const [recording, tooShort, privateClip] = current.steps
  const publish = await owner.call(form + '/publish', { expectedVersion: current.flow.draftVersion })
  expect(publish.status, await publish.clone().text()).toBe(201)
  const { revision } = await (await owner.call(form + '/results')).json<{ revision: { id: string } }>()
  const bytes = recordingBytes()
  const start = async () => {
    const response = await owner.call(publicForm + '/sessions', { deviceClass: 'desktop' }, { auth: false })
    expect(response.status).toBe(201)
    const { sessionId, sessionToken, loadTime } = await response.json<{ sessionId: string; sessionToken: string; loadTime: string }>()
    return { sessionId, sessionToken, loadTime, idempotencyKey: crypto.randomUUID() }
  }
  let meta = await start()
  const submit = (answers: Array<{ id: string; content?: Uint8Array<ArrayBuffer>; mime?: string }>, honeypot = '') => {
    const body = new FormData()
    body.set('response', JSON.stringify({ ...meta, honeypot, answers: answers.map(({ id }) => ({ stepId: id, value: 1 })) }))
    for (const { id, content = bytes, mime = 'audio/webm' } of answers) {
      body.append('file:' + id, new File([content], 'client-chosen-name.webm', { type: mime }))
    }
    return owner.call(publicForm + '/responses/upload', body, { auth: false })
  }
  const tick = () => runScheduledMaintenance(
    createScheduledController({ scheduledTime: Date.now(), cron: '* * * * *' }),
    { ...env, APP_ORIGIN: 'http://localhost' },
  )

  const transcript = 'The queue at lunch was far too long.'
  const submitted: string[] = []
  vi.setSystemTime(Date.now() + 4000)
  try {
    const long = await submit([{ id: tooShort.id }])
    expect(long.status).toBe(400)
    expect((await long.json<{ message: string }>()).message).toContain('no longer than 1 second')
    expect((await submit([{ id: recording.id, content: new Uint8Array([26, 69, 223, 163]) }])).status).toBe(400)
    expect((await submit([{ id: recording.id, mime: 'video/webm' }])).status).toBe(400)
    const complete = async (clips: Parameters<typeof submit>[0], quarantine = false) => {
      const result = await submit(clips, quarantine ? 'bot' : '')
      expect(result.status, await result.clone().text()).toBe(201)
      const receipt = await result.json<{ responseId: string; disposition: string }>()
      expect(receipt.disposition).toBe(quarantine ? 'quarantined' : 'released')
      meta = await start()
      vi.setSystemTime(Date.now() + 4000)
      return receipt.responseId
    }
    submitted.push(await complete([{ id: recording.id }, { id: privateClip.id }]))
    for (let i = 1; i < 5; i++) submitted.push(await complete([{ id: recording.id }]))
    await complete([{ id: recording.id }], true)

    const submission = form + '/submissions/' + submitted[0]
    const detail = async () => await (await owner.call(submission)).json<{ attachments: Array<{ id: string; stepId: string; transcription: string }> }>()
    const clip = (await detail()).attachments.find(file => file.stepId === recording.id)!
    const link = submission + '/attachments/' + clip.id + '/link'
    const foreign = await googleHttp()
    expect((await foreign.call(link)).status).toBe(404)

    await tick()
    expect((await ai.requests()).length).toBe(0)
    const connections = new IntegrationConnections(createPencilPlatform('http://localhost', env))
    const connection = { provider: 'compatible' as const, model: aiBindings.AI_MODEL, baseUrl: aiBindings.AI_BASE_URL, apiKey: aiBindings.AI_API_KEY }
    await connections.saveAnalysis(connection, foreign.workspace)
    await tick()
    expect((await ai.requests()).length).toBe(0)
    expect((await detail()).attachments.find(file => file.id === clip.id)?.transcription).toBe('queued')

    const legacy = await sealValue(env.SESSION_SECRET, 'analysis', connection)
    await env.DB.prepare("UPDATE integration_connections SET sealed=? WHERE kind='analysis'").bind(legacy).run()
    await tick()
    expect(await ai.requests()).toHaveLength(0)

    await connections.saveAnalysis(connection, owner.workspace)
    await ai.script(...submitted.map(() => ({ status: 200, body: { text: transcript } })))
    await tick()
    await tick()
    await tick()
    const requests = await ai.requests()
    expect(requests.map(request => request.path)).toEqual(submitted.map(() => '/v1/audio/transcriptions'))
    for (const request of requests) {
      expect(request.body.includes('name="file"; filename="Audio recording.webm"')).toBe(true)
      expect(request.body.includes('Content-Type: audio/webm')).toBe(true)
      expect(request.body.includes('whisper-1')).toBe(true)
      expect(request.body.includes(submitted[0])).toBe(false)
    }
    expect(Object.fromEntries((await detail()).attachments.map(file => [file.stepId, file.transcription]))).toEqual({
      [recording.id]: 'complete',
      [privateClip.id]: 'off',
    })
    const ledger = await (await owner.call(form + '/ledger?search=queue')).json<{ total: number; responses: LedgerResponse[] }>()
    expect(ledger.total).toBe(5)
    expect(ledger.responses.flatMap(row => row.answers).filter(item => item.stepId === recording.id).map(item => item.displayValue)).toEqual(submitted.map(() => transcript))
    const exported = await owner.call('/api/app/backup/export', {})
    expect(exported.status).toBe(200)
    const backup = await exported.json<BackupArchive>()
    expect(backup.payload.objects?.filter(object => object.mime === 'audio/webm')).toHaveLength(7)
    expect((await owner.call('/api/app/backup/check', backup)).status).toBe(200)

    const quote = { responseId: submitted[0], questionId: recording.id, start: 0, end: transcript.length, text: transcript }
    await ai.script(answer({ outcome: 'findings', reason: '', themes: [theme('Long queues', submitted, [quote])], recommendations: [] }))
    const response = await owner.call('/api/app/analysis', { flowId, revisionId: revision.id, questionIds: [recording.id, privateClip.id] })
    expect(response.status, await response.clone().text()).toBe(201)
    const run = await response.json<{ id: string; state: string; themes: Array<{ id: string; quotes: unknown[] }> }>()
    expect(run.state).toBe('completed')
    expect(run.themes[0].quotes).toEqual([expect.objectContaining({ excerpt: transcript })])
    const sent = (await ai.requests()).at(-1)!
    expect(sent.path).toBe('/v1/responses')
    const evidence = JSON.parse(JSON.parse(sent.body).input[1].content[0].text)
    expect(evidence.responses.every((item: { answers: unknown }) => JSON.stringify(item.answers) === JSON.stringify({ [recording.id]: transcript }))).toBe(true)
    const behind = await (await owner.call(`/api/app/analysis/${run.id}/themes/${run.themes[0].id}/responses`)).json<{ responses: Array<{ id: string; answers: Array<{ text: string }> }> }>()
    expect(behind.responses.find(item => item.id === submitted[0])?.answers[0].text).toBe(transcript)
    await connections.saveAnalysis(connection, foreign.workspace)
    const foreignProvider = await owner.call('/api/app/analysis', { flowId, revisionId: revision.id, questionIds: [recording.id] })
    expect(foreignProvider.status).toBe(201)
    expect(await foreignProvider.json()).toMatchObject({ state: 'failed', errorCode: 'ai_misconfigured' })
    expect(await ai.requests()).toHaveLength(submitted.length + 1)

    const signed = (await owner.call(link)).headers.get('location')!
    expect((await owner.call(signed)).status).toBe(200)
    expect((await owner.call('/api/app/responses/' + submitted[0], undefined, { method: 'DELETE' })).status).toBe(204)
    expect((await owner.call(signed)).status).toBe(404)
    expect((await env.FORM_ASSETS.list({ prefix: `uploads/${owner.workspace}/${flowId}/${submitted[0]}/` })).objects).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})
