import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import type { BuilderDraft, Ledger, QuestionReport } from '../../src/core/app/api'
import { ResponseEventDispatcher } from '../../src/core/features/webhooks/dispatcher'
import { contract } from '../../src/test/contract'
import { developmentInbox } from '../helpers/development-outbox'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { httpExport } from '../helpers/report-download'
import { matureLoad } from './load-time-fixture'
import { deliver, stripe, stripeEvent, stripeKey, webhookSecret } from './payment-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
let cookie = '', address = 0
const request = (path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST') => SELF.fetch('http://localhost' + path, {
  method, headers: { Host: 'localhost', Origin: 'http://localhost', 'Content-Type': 'application/json', Cookie: cookie, 'CF-Connecting-IP': `198.18.213.${++address % 250}` },
  ...(data === undefined ? {} : { body: JSON.stringify(data) }), redirect: 'manual',
})

async function call<T>(path: string, data?: unknown, method?: string): Promise<T> {
  const response = await request(path, data, method)
  expect(response.ok, response.ok ? path : `${path}: ${await response.text()}`).toBe(true)
  return response.status === 204 ? undefined as T : response.json<T>()
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  await call('/health')
  const owner = await env.DB.prepare('SELECT email FROM operators ORDER BY created_at, id LIMIT 1').first<{ email: string }>()
  await call('/auth/magic-link', { email: owner!.email })
  const inbox = await developmentInbox(path => SELF.fetch('http://localhost' + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), owner!.email)
  const login = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
  expect(login.status).toBe(303)
  cookie = login.headers.get('set-cookie')!.split(';')[0]
})

contract(['RESP-022', 'RESP-016', 'LEDG-004'], 'holds each enabled quality flag out of results until an operator releases the response', async () => {
  const slug = 'synthetic-pencil-full-quality'
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Response quality review', slug })
  const root = `/api/app/flows/${flow.id}`, publicPath = `/api/public/flows/${slug}`
  const read = () => call<BuilderDraft>(root + '/draft')
  const rows = [{ id: 'speed', label: 'Speed' }, { id: 'clarity', label: 'Clarity' }]
  const choices = [{ label: 'Good', value: 'good' }, { label: 'Poor', value: 'poor' }]
  const add = async (step: unknown) => call(root + '/draft/steps', { expectedVersion: (await read()).flow.draftVersion, step })
  await add({ kind: 'question', questionType: 'matrix', prompt: 'How did we do?', required: true, questionSettings: { matrixRows: rows, matrixMode: 'single' }, choices })
  await add({ kind: 'question', questionType: 'long_text', prompt: 'What stood out?', required: true })
  await add({ kind: 'question', questionType: 'short_text', prompt: 'Any other feedback?', required: false })
  await add({ kind: 'completion', questionType: null, prompt: 'Thank you' })
  const draft = await read()
  const settings = { straightLining: true, fastCompletion: true, repeatedText: true, gibberish: true }
  expect((await request(root + '/draft/settings', { expectedVersion: draft.flow.draftVersion, settings: { ...draft.formSettings, responseQuality: { fastCompletion: 'yes' } } }, 'PUT')).status).toBe(400)
  expect(await call(root + '/draft/settings', { expectedVersion: draft.flow.draftVersion, settings: { ...draft.formSettings, responseQuality: settings } }, 'PUT')).toMatchObject({ kind: 'updated' })
  expect((await read()).formSettings?.responseQuality).toEqual(settings)
  const published = await call<{ kind: string; revision: { id: string } }>(root + '/publish', { expectedVersion: (await read()).flow.draftVersion })
  expect(published.kind).toBe('published')

  const [grid, openText, otherText] = draft.steps
  const [good, poor] = draft.choices.filter(choice => choice.stepId === grid.id)
  const mixed = { speed: good.id, clarity: poor.id }, uniform = { speed: good.id, clarity: good.id }
  const submit = async (value: string, milliseconds = 90_000, matrix = mixed, other?: string) => {
    const session = await call<{ sessionId: string; sessionToken: string; loadTime: string }>(publicPath + '/sessions', { source: 'direct', deviceClass: 'desktop' })
    await matureLoad(session, milliseconds)
    const answers = [{ stepId: grid.id, value: matrix }, { stepId: openText.id, value }]
    if (other) answers.push({ stepId: otherText.id, value: other })
    return call<{ responseId: string; disposition: string }>(publicPath + '/responses', { ...session, idempotencyKey: session.sessionId, answers })
  }

  const repeated = 'Please add more weekend workshops.'
  const accepted = [
    await submit('A quick but legitimate answer.', 3_050),
    await submit(`\u3000${repeated}\u00a0`, 60_000),
    await submit('The seating was comfortable.'),
    await submit('老师讲得很清楚，谢谢。'),
    await submit('The printed guide was helpful.', 120_000, mixed, repeated),
    await submit('Registration was easy.', 150_000),
  ]
  expect(accepted.map(receipt => receipt.disposition)).toEqual(Array(6).fill('released'))
  const concurrent = await Promise.all([submit('Offer a glossary for participants.'), submit('Offer a glossary for participants.')])
  expect(concurrent.map(receipt => receipt.disposition).sort()).toEqual(['quarantined', 'released'])
  const concurrentDuplicate = concurrent.find(receipt => receipt.disposition === 'quarantined')!
  const cases = [
    { receipt: await submit('Leave time for questions.', 90_000, uniform), reasons: ['matrix-straight-lining'] },
    { receipt: await submit('I liked the practical examples.', 3_050), reasons: ['fast-completion'] },
    { receipt: await submit('\u202fPLEASE ADD MORE WEEKEND WORKSHOPS.\u2003'), reasons: ['repeated-open-text'] },
    { receipt: await submit('asdfghjkl'), reasons: ['likely-gibberish'] },
    { receipt: await submit('xzxzxzxzxzxz', 3_050, uniform, 'aaaaaaaaaaaa'), reasons: ['fast-completion', 'likely-gibberish', 'matrix-straight-lining'] },
    { receipt: concurrentDuplicate, reasons: ['repeated-open-text'] },
  ]
  const revisionId = published.revision.id
  type Held = { id: string; quarantineReason: string; answers: Array<{ stepId: string; value: unknown }> }
  const quarantine = () => call<Held[]>(`/api/app/revisions/${revisionId}/quarantine`)
  const held = await quarantine()
  expect(held).toHaveLength(cases.length)
  for (const { receipt, reasons } of cases) {
    expect(receipt.disposition).toBe('quarantined')
    expect(held.find(row => row.id === receipt.responseId)?.quarantineReason.split(',').sort()).toEqual(reasons)
  }
  expect(held.find(row => row.id === cases[3].receipt.responseId)?.answers).toContainEqual({ stepId: openText.id, value: 'asdfghjkl' })
  const counts = async (total: number) => {
    expect(await call(root + '/results')).toMatchObject({ completedResponses: total })
    expect(await call<Ledger>(root + '/ledger')).toMatchObject({ total })
    const questions = await call<QuestionReport[]>(root + '/questions?revisionId=' + revisionId)
    expect(questions.find(question => question.id === openText.id)?.answered).toBe(total)
  }
  await counts(7)
  const exportPath = root + '/responses/export'
  const before = await httpExport(request, exportPath)
  expect(before.excludedQuarantined).toBe(cases.length)
  expect(before.responses.map(response => response.id).sort()).toEqual([...accepted, ...concurrent.filter(row => row.disposition === 'released')].map(row => row.responseId).sort())
  const included = await httpExport(request, exportPath + '?includeAutomatedExclusions=true')
  expect(included.responses.filter(response => response.state === 'quarantined').map(response => response.id).sort()).toEqual(held.map(row => row.id).sort())
  for (const row of held) {
    expect(included.responses.find(response => response.id === row.id)).toMatchObject({
      quarantineReason: row.quarantineReason,
      answers: expect.arrayContaining(row.answers.map(answer => expect.objectContaining(answer))),
    })
  }

  for (const [index, { receipt }] of cases.entries()) {
    await call(`/api/app/responses/${receipt.responseId}/release`, {})
    await counts(8 + index)
  }
  expect(await quarantine()).toEqual([])
  expect((await httpExport(request, exportPath)).responses).toHaveLength(13)

  const pinned = await call<{ sessionId: string; sessionToken: string; loadTime: string }>(publicPath + '/sessions', { source: 'direct', deviceClass: 'desktop' })
  await matureLoad(pinned, 90_000)
  const updated = await read()
  await call(root + '/draft/settings', { expectedVersion: updated.flow.draftVersion, settings: { ...updated.formSettings, responseQuality: { gibberish: false } } }, 'PUT')
  expect(await call(root + '/publish', { expectedVersion: (await read()).flow.draftVersion })).toMatchObject({ kind: 'published' })
  const pinnedReceipt = await call(publicPath + '/responses', {
    ...pinned, idempotencyKey: pinned.sessionId,
    answers: [{ stepId: grid.id, value: mixed }, { stepId: openText.id, value: 'asdfghjkl' }],
  })
  expect(pinnedReceipt).toMatchObject({ disposition: 'quarantined' })
  expect(await quarantine()).toMatchObject([{ quarantineReason: 'likely-gibberish' }])
  expect(await submit('asdfghjkl')).toMatchObject({ disposition: 'released' })
})

contract(['RESP-022', 'PAY-001'], 'checks replacement answers before an unpaid checkout can contribute to results', async () => {
  const slug = 'synthetic-pencil-quality-checkout'
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Checkout quality review', slug })
  const root = `/api/app/flows/${flow.id}`, publicPath = `/api/public/flows/${slug}`
  const read = () => call<BuilderDraft>(root + '/draft')
  const add = async (step: unknown) => call<{ step: { id: string } }>(root + '/draft/steps', { expectedVersion: (await read()).flow.draftVersion, step })
  const { step: note } = await add({ kind: 'question', questionType: 'long_text', prompt: 'Delivery instructions', required: true })
  await add({
    kind: 'payment', questionType: null, prompt: 'Pay for delivery',
    questionSettings: { payment: { products: [{ id: 'delivery', name: 'Delivery', unitAmount: 4000 }], options: [], minimum: 50, maximum: 10000 } },
  })
  await add({ kind: 'completion', questionType: null, prompt: 'Thank you' })
  await call('/api/app/connections/payment', { secretKey: stripeKey, webhookSecret }, 'PUT')
  await call('/api/app/webhooks', { url: 'http://127.0.0.1:9/response-quality', flowId: flow.id })
  const draft = await read()
  await call(root + '/draft/settings', { expectedVersion: draft.flow.draftVersion, settings: { ...draft.formSettings, responseQuality: { repeatedText: true, gibberish: true } } }, 'PUT')
  const { revision } = await call<{ revision: { id: string } }>(root + '/publish', { expectedVersion: (await read()).flow.draftVersion })
  const session = await call<{ sessionId: string; sessionToken: string; loadTime: string }>(publicPath + '/sessions', { source: 'direct', deviceClass: 'desktop' })
  await matureLoad(session)
  const idempotencyKey = session.sessionId
  const submit = (credentials: typeof session, value: string) => call<{ responseId: string; disposition: string; payment: { checkoutUrl: string } }>(
    publicPath + '/responses', { ...credentials, idempotencyKey, answers: [{ stepId: note.id, value }] },
  )
  const first = await submit(session, 'Use the main entrance.')
  expect(first.disposition).toBe('released')
  const creations = async () => (await env.DB.prepare("SELECT id, attempts FROM response_event_deliveries WHERE response_id=? AND event_type='response.created'").bind(first.responseId).all<{ id: string; attempts: number }>()).results
  const originalEvents = await creations()
  expect(originalEvents).toHaveLength(1)
  const checkoutId = (receipt: typeof first) => new URL(receipt.payment.checkoutUrl).pathname.split('/').at(-1)!
  const cancel = async (receipt: typeof first) => {
    const url = new URL((await stripe.state()).sessions[checkoutId(receipt)].cancel_url)
    const { sessionId, sessionToken, loadTime } = await call<typeof session>(publicPath + '/payments/return', { token: url.searchParams.get('payment-key'), outcome: 'cancel' })
    return { sessionId, sessionToken, loadTime }
  }
  const flagged = await submit(await cancel(first), 'asdfghjkl')
  expect(flagged).toMatchObject({ responseId: first.responseId, disposition: 'quarantined' })
  const corrected = await submit(await cancel(flagged), 'Use the side entrance.')
  expect(corrected).toMatchObject({ responseId: first.responseId, disposition: 'quarantined' })
  expect(await deliver(await stripeEvent('checkout.session.completed', await stripe.settle('complete', checkoutId(corrected))))).toMatchObject({ outcome: 'applied' })
  expect(await call(`/api/app/revisions/${revision.id}/quarantine`)).toMatchObject([{
    id: first.responseId, quarantineReason: 'likely-gibberish', answers: [{ stepId: note.id, value: 'Use the side entrance.' }],
  }])
  expect(await call(root + '/results')).toMatchObject({ completedResponses: 0 })
  expect(await call<Ledger>(root + '/ledger')).toMatchObject({ total: 0 })
  const dispatcher = new ResponseEventDispatcher(env.DB, env.SESSION_SECRET, true)
  expect(await dispatcher.sendNow(originalEvents[0].id)).toBe(false)
  expect(await creations()).toEqual(originalEvents)
  await call(`/api/app/responses/${first.responseId}/release`, {})
  expect(await call(root + '/results')).toMatchObject({ completedResponses: 1 })
  expect(await creations()).toEqual(originalEvents)
})
