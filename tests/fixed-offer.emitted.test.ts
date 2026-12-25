import { createHmac, randomUUID, webcrypto } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { openFromBusiness } from './helpers/business-open.mjs'
import { emittedWorker } from './helpers/emitted-worker.mjs'
import { createProtocol, errorCode, ERROR } from '../src/base/agent-door/conformance/protocol.mjs'
import { accessToken, heldPolicy, seconds, signJws } from '../src/base/agent-door/conformance/crypto.mjs'
import surface from '../agent-surface.json'
import manifest from '../seed.json'
import { signupInput } from './fixtures/form-import/signup'

const origin = 'https://forms.example.test'
const relay = 'https://mail.example.test/api/managed-mail/send'
const email = 'owner@example.test'
const flowName = (verb: string) => 'pencil.flows.' + verb

async function withOfferDoor(outbound: (request: Request) => Promise<Response>, run: (context: {
  door: ReturnType<typeof createProtocol>
  link: (rev: number, detached?: boolean) => Promise<void>
  call: (verb: string, args: object) => Promise<any>
  tools: any[]
}) => Promise<void>) {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const kid = randomUUID(), installationId = randomUUID(), issuer = 'https://issuer.example.test'
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  const business = 'synthetic-pencil', sub = randomUUID()
  const bindings = {
    APP_ORIGIN: origin, SEED_ADMIN_EMAIL: email, SESSION_SECRET: randomUUID(), SETUP_TOKEN: randomUUID(),
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' } }),
    MAIL_PROVIDER: 'rer', MAIL_FROM: 'Studio <apps@relay.example.test>', MAIL_RELAY_URL: relay,
    MAIL_API_KEY: randomUUID(), PENCIL_LOCAL_DEVELOPMENT: 'false', SEED_SAMPLE_DATA: 'false',
  }
  const runtime = await emittedWorker(bindings, outbound)
  try {
    let serial = 0
    const fetch = (url: string, init: RequestInit) => runtime.dispatchFetch(url, { ...init,
      headers: { Host: new URL(origin).host, 'CF-Connecting-IP': '192.0.2.' + ++serial, ...init.headers } })
    const boot = await fetch(origin + '/auth/bootstrap', { method: 'POST', redirect: 'manual',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bindings.SETUP_TOKEN, displayName: 'Synthetic owner' }) })
    expect(boot.status).toBe(303)
    const cookie = boot.headers.get('set-cookie')!.split(';')[0]
    const door = createProtocol({ origin, fetch, surface, business, consent: randomUUID(), agentId: randomUUID(),
      signer: { privateKey: pair.privateKey, issuer, installationId, kid }, person: { email, sub, cookie },
      points: [], seq: 0, revision: 0 })
    const link = async (rev: number, detached = false) => {
      const iat = seconds()
      const settings = await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
        v: 1, iss: issuer, aud: origin, sub: installationId, business, email, owner_id: sub,
        jti: randomUUID(), iat, exp: iat + 300, rev, values: {}, logo: null, team: null, ...(detached && { detached }),
      })
      const response = await door.personRequest('/api/rer/business-settings', { method: 'POST', body: JSON.stringify({ settings }) })
      expect(response.ok).toBe(true)
    }
    await link(1)
    await door.adopt(heldPolicy())
    door.person.cookie = await openFromBusiness({ database: name => runtime.getD1Database(name), origin, fetch, signer: door.signer, ownerId: sub })
    const call = async (verb: string, args: object) => {
      const answer = await door.tool(flowName(verb), args)
      expect(errorCode(answer), verb).toBeNull()
      expect(answer.result?.structuredContent, verb).toBeDefined()
      return answer.result.structuredContent
    }
    const tools = (await door.mcp('tools/list')).result.tools
    await run({ door, link, call, tools })
  } finally { await runtime.dispose() }
}

contract(['PAY-001', 'FLOW-006'], 'a discovered fixed offer reaches the approved public revision and stops before unconfigured Checkout', async () => {
  let outbound = 0
  await withOfferDoor(async () => {
    outbound++
    throw new Error('No provider requests permitted')
  }, async ({ door, call, tools, link }) => {
    const schema = tools.find(tool => tool.name === flowName('add_step')).inputSchema.properties.step
    const settings = schema.properties.questionSettings.anyOf.find(option => option.type === 'object')
    const pricing = settings.properties.payment
    expect(pricing.required).toEqual(expect.arrayContaining(['products', 'options', 'minimum', 'maximum']))
    expect(pricing.properties.products.items.properties.unitAmount.type).toBe('integer')
    const [consent, offer, completion] = schema.examples
    expect(consent).toMatchObject({ kind: 'question', questionType: 'consent', required: true })
    expect(offer).toMatchObject({ kind: 'payment', questionType: null })
    const payment = offer.questionSettings.payment
    expect(payment).toMatchObject({ products: [{ unitAmount: 1900, quantity: 1 }], options: [], minimum: 1900, maximum: 1900 })

    const { id: flowId } = await call('create', { title: 'Workshop', slug: 'workshop', idempotency_key: randomUUID() })
    const read = () => call('read', { flowId })
    const versioned = (version: number) => ({ flowId, expectedVersion: version, expected_revision: version, idempotency_key: randomUUID() })
    const empty = await read()
    expect(empty.steps).toEqual([])
    const first = await call('add_step', { ...versioned(empty.flow.draftVersion), step: consent })
    const add = (step: object) => ({ ...versioned(first.draftVersion), step })
    const addStep = flowName('add_step')
    const reader = await accessToken(door, { scope: 'pencil.flows.read' })
    expect((await door.tool(addStep, add(offer), { token: reader })).status).toBe(403)
    expect(errorCode(await door.tool(addStep, { ...versioned(empty.flow.draftVersion), step: offer }))).toBe('revision_conflict')
    expect(errorCode(await door.tool(addStep, { ...add(offer), expectedVersion: empty.flow.draftVersion }))).toBe('conflict')
    for (const invalid of [
      { options: undefined }, { currency: 'EUR' }, { products: [{ ...payment.products[0], unitAmount: 19.5 }] },
      { minimum: 2000 }, { mode: 'subscription', interval: 'month' },
      { interval: 'month', priceId: 'price_workshop' }, { mode: 'subscription', priceId: 'price_workshop' },
    ]) {
      const step = { ...offer, questionSettings: { payment: { ...payment, ...invalid } } }
      expect(['invalid_arguments', 'VALIDATION_ERROR']).toContain(errorCode(await door.tool(addStep, add(step))))
    }
    const unchanged = await read()
    expect(unchanged.stepIds).toEqual([first.step.id])
    expect(unchanged.flow.draftVersion).toBe(first.draftVersion)

    const args = add(offer)
    const second = await call('add_step', args)
    expect(await call('add_step', args)).toEqual(second)
    const last = await call('add_step', { ...versioned(second.draftVersion), step: completion })
    const draft = await read()
    const ids = [first.step.id, second.step.id, last.step.id]
    expect(draft.stepIds).toEqual(ids)
    expect(draft.steps).toMatchObject([{ ...consent, nextStepId: ids[1] }, { ...offer, nextStepId: ids[2] }, completion])
    const preview = await call('preview', { flowId, answers: { [ids[0]]: true } })
    expect(preview).toMatchObject({ draftVersion: last.draftVersion, preview: true, complete: true })
    expect(preview.screens.map(screen => screen.stepId)).toEqual(ids)
    expect(preview).toMatchObject({ answerIssues: [], publishIssues: [], checkout: 'not_connected' })
    expect((await call('preview', { flowId, answers: {} })).answerIssues).toMatchObject([{ stepId: ids[0] }])

    const publish = flowName('publish')
    const pending = await door.tool(publish, versioned(preview.draftVersion))
    expect(pending.result?.resultType).toBe('input_required')
    expect((await read()).flow.currentPublishedRevisionId).toBeNull()
    const path = '/api/public/flows/' + draft.flow.slug
    expect((await door.request(path)).status).toBe(404)
    expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
    const live = await read()
    const revisionId = live.flow.currentPublishedRevisionId
    expect(revisionId).toBe(draft.revision.id)
    expect(revisionId).not.toBe(live.revision.id)

    // A visitor uses the published graph, even after a later private edit.
    await call('update_step', { ...versioned(live.flow.draftVersion), stepId: ids[1], required: false,
      prompt: 'Private draft', questionSettings: { payment: { ...payment,
        products: [{ ...payment.products[0], unitAmount: 2500 }], minimum: 2500, maximum: 2500 } } })
    expect((await read()).flow.hasUnpublishedChanges).toBe(true)
    const page = await door.request('/f/' + live.flow.slug)
    expect(page.status).toBe(200)
    await page.body?.cancel()
    const publicPost = (route: string, body: object) => door.request(path + route, { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const start = await publicPost('/sessions', { source: 'direct', deviceClass: 'desktop' })
    expect(start.status).toBe(201)
    const session = await start.json()
    expect(session.revisionId).toBe(revisionId)
    expect(session.flow.steps).toMatchObject([{ ...consent, id: ids[0] }, { ...offer, id: ids[1] }, { ...completion, id: ids[2] }])
    const visitor = { sessionId: session.sessionId, sessionToken: session.sessionToken }
    expect((await publicPost('/sessions/advance', { ...visitor, stepId: ids[1] })).status).toBe(204)
    const answers = [{ stepId: ids[0], value: true }]
    const submit = async (value: boolean) => {
      const response = await publicPost('/responses', { ...visitor,
        loadTime: session.loadTime, idempotencyKey: randomUUID(), answers: [{ stepId: ids[0], value }] })
      expect(response.status).toBe(400)
      return response.json()
    }
    expect(await submit(false)).toMatchObject({ error: 'VALIDATION_ERROR', details: [{ stepId: ids[0] }] })
    const disconnected = await submit(true)
    expect(disconnected.error).toBe('VALIDATION_ERROR')
    expect(disconnected.details).toBeUndefined()
    expect(disconnected.responseId).toBeUndefined()
    const results = () => call('results', { flowId, revisionId })
    const { questions } = await results()
    expect(questions).toMatchObject(ids.map(id => ({ id, revisionId, answered: 0, testAnswered: 0 })))
    expect(questions[1].reached).toBe(1)
    expect(JSON.parse(questions[1].settingsJson)).toEqual({ payment })

    const test = await call('record_test_response', { flowId, revisionId, expected_revision: revisionId,
      idempotency_key: randomUUID(), answers })
    expect(test).toMatchObject({ test: true, revisionId, completionStepId: ids[2] })
    expect((await results()).testResponses).toMatchObject([{ test: true, responseId: test.responseId }])
    const ledger = await door.personJson('/api/app/flows/' + flowId + '/ledger?revisionId=' + revisionId)
    expect(ledger.responses).toMatchObject([{ id: test.responseId, test: true,
      answers: [{ stepId: ids[0], value: { accepted: true, statement: consent.questionSettings.statement } }] }])
    expect(ledger.responses[0].payment).toBeFalsy()

    // A reviewer cannot approve a different draft after another edit.
    const earlier = await door.tool(publish, versioned((await read()).flow.draftVersion))
    expect(earlier.result?.resultType).toBe('input_required')
    const welcome = await call('add_step', { ...versioned((await read()).flow.draftVersion),
      step: { kind: 'welcome', questionType: null, prompt: 'Workshop' } })
    expect(welcome.step.nextStepId).toBe(first.step.id)
    expect((await door.decideApproval(earlier)).body.approval).toMatchObject({ state: 'refused', code: 'revision_conflict' })

    // A price outside the saved bounds cannot replace the public revision, even with approval.
    const changed = await read()
    const invalid = await call('update_step', { ...versioned(changed.flow.draftVersion), stepId: ids[1], required: false,
      prompt: offer.prompt, questionSettings: { payment: { ...payment, minimum: 2000, maximum: 2000 } } })
    // No person is asked to approve it: the agent gets the step and the reason straight away.
    const issues = [{ stepId: ids[1], reason: expect.stringMatching(/\S/) }]
    expect((await call('preview', { flowId, answers: {} })).publishIssues).toMatchObject(issues)
    const waiting = async () => (await door.personJson('/agents/api/approvals')).approvals.filter(item => item.state === 'pending')
    const refused = await door.tool(publish, versioned(invalid.draftVersion))
    expect(errorCode(refused)).toBe('VALIDATION_ERROR')
    expect(refused.result._meta[ERROR]).toMatchObject({ message: expect.stringMatching(/\S/), issues })
    expect(await waiting()).toEqual([])
    const byOwner = await door.personRequest('/api/app/flows/' + flowId + '/publish', { method: 'POST',
      body: JSON.stringify({ expectedVersion: invalid.draftVersion }) })
    expect(byOwner.status).toBe(400)
    expect(await byOwner.json()).toMatchObject({ error: 'VALIDATION_ERROR', details: issues })
    expect((await read()).flow.currentPublishedRevisionId).toBe(revisionId)
    const close = await door.tool(flowName('close'), { flowId, expected_revision: invalid.draftVersion + ':open', idempotency_key: randomUUID() })
    expect(close.result?.resultType).toBe('input_required')
    expect((await door.decideApproval(close)).body.approval.state).toBe('executed')
    expect((await read()).flow.status).toBe('closed')
    // Whoever pays is never asked a question behind the payment step, so the agent is told as soon as it adds one.
    expect(welcome.warning).toBeUndefined()
    const behind = await call('add_step', { ...versioned((await read()).flow.draftVersion),
      step: { kind: 'question', questionType: 'short_text', prompt: 'Any allergies?' } })
    expect(behind.warning).toContain(offer.prompt)
    const next = versioned((await read()).flow.draftVersion)
    const pause = async (paused: boolean) => {
      const response = await door.personRequest('/agents/api/pause', { method: 'POST', body: JSON.stringify({ paused }) })
      expect(response.ok).toBe(true)
    }
    await pause(true)
    expect(errorCode(await door.tool(addStep, { ...next, step: offer }))).toBe('agents_paused')
    await pause(false)
    await link(2, true)
    expect((await door.tool(addStep, { ...next, step: offer })).status).toBe(401)
    expect((await door.personJson('/api/app/flows/' + flowId + '/draft')).steps).toHaveLength(5)
    expect(outbound).toBe(0)
  })
}, 60_000)

contract(['PAY-001', 'PAY-003', 'PAY-005'], 'payment outcomes use released Results and a current separate grant', async () => {
  const webhookSecret = 'whsec_' + randomUUID()
  const sessions: URLSearchParams[] = []
  const refunds: Array<{ id: string; amount: number; payment_intent: string; status: string; charge: string; currency: string }> = []
  let priceAmount = 1900, requests = 0, livemode = false
  const outbound = async (request: Request) => {
    requests++
    const url = new URL(request.url)
    if (url.origin !== 'https://api.stripe.com') throw new Error('Unexpected network destination')
    if (url.pathname === '/v1/prices/price_workshop') return Response.json({
      active: true, currency: 'usd', unit_amount: priceAmount, recurring: { interval: 'month', interval_count: 1 },
    })
    if (url.pathname === '/v1/checkout/sessions' && request.method === 'POST') {
      sessions.push(new URLSearchParams(await request.text()))
      const id = 'cs_fixture_' + sessions.length
      return Response.json({ id, status: 'open', payment_status: 'unpaid', livemode, url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
    }
    if (url.pathname === '/v1/invoices/in_fixture') return Response.json({
      payment_intent: 'pi_fixture', subscription: 'sub_fixture', currency: 'usd', amount_paid: 1700,
    })
    if (url.pathname === '/v1/refunds' && url.searchParams.get('payment_intent') === 'pi_fixture') {
      return Response.json({ data: refunds, has_more: false })
    }
    if (url.pathname === '/v1/charges/ch_fixture') return Response.json({
      id: 'ch_fixture', payment_intent: 'pi_fixture', amount_refunded: refunds.reduce((sum, row) => sum + row.amount, 0),
    })
    throw new Error('Unexpected provider call')
  }
  await withOfferDoor(outbound, async ({ door, tools, call, link }) => {
    const connect = async (mode: 'test' | 'live') => {
      livemode = mode === 'live'
      const secretKey = 'rk_' + mode + '_' + randomUUID().replaceAll('-', '')
      const response = await door.personRequest('/api/app/connections/payment', {
        method: 'PUT', body: JSON.stringify({ secretKey, webhookSecret }),
      })
      expect(response.ok).toBe(true)
    }
    const event = async (type: string, object: object, options: {
      id?: string; forged?: boolean; livemode?: boolean; created?: number
    } = {}) => {
      const at = seconds()
      const body = JSON.stringify({ type, id: options.id ?? 'evt_' + randomUUID(), created: options.created ?? at,
        livemode: options.livemode ?? true, data: { object } })
      const signature = createHmac('sha256', options.forged ? randomUUID() : webhookSecret).update(at + '.' + body).digest('hex')
      const response = await door.request('/api/public/payments/stripe', { method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + at + ',v1=' + signature } })
      return (await response.json()).outcome
    }
    const [consent, offer, end] = tools.find(tool => tool.name === flowName('add_step')).inputSchema.properties.step.examples
    consent.questionSettings.statement = 'I agree to pay USD 19 per month.'
    Object.assign(offer.questionSettings.payment, { mode: 'subscription', interval: 'month', priceId: 'price_workshop' })
    const { id: flowId } = await call('create', { title: 'Membership', slug: 'membership', idempotency_key: randomUUID() })
    const guard = (v: number) => ({ flowId, expectedVersion: v, expected_revision: v, idempotency_key: randomUUID() })
    let version = (await call('read', { flowId })).flow.draftVersion
    for (const step of [consent, offer, end]) version = (await call('add_step', { ...guard(version), step })).draftVersion
    const publish = async (v: number) => {
      const pending = await door.tool(flowName('publish'), guard(v))
      expect(pending.result?.resultType).toBe('input_required')
      expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
      return call('read', { flowId })
    }
    const live = await publish(version)
    const revisionId = live.flow.currentPublishedRevisionId
    const target = { flowId, revisionId }
    const stepId = live.steps[1].id
    const answers = [{ stepId: live.steps[0].id, value: true }]
    const ledger = () => door.personJson('/api/app/flows/' + flowId + '/ledger?revisionId=' + revisionId)
    const post = (route: string, body: object) => door.request('/api/public/flows/membership/' + route, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const start = async () => {
      const session = await (await post('sessions', { source: 'direct', deviceClass: 'desktop' })).json()
      const visitor = { sessionId: session.sessionId, sessionToken: session.sessionToken }
      expect((await post('sessions/advance', { ...visitor, stepId })).status).toBe(204)
      return { ...visitor, loadTime: session.loadTime, answers, idempotencyKey: randomUUID() }
    }
    const submit = async (input: object) => {
      const response = await post('responses', input)
      expect(response.ok).toBe(true)
      return response.json()
    }
    const tool = flowName('payment_outcomes')
    const scope = 'pencil.payments.read'
    expect(tools.find(item => item.name === tool)).toMatchObject({
      annotations: { readOnlyHint: true }, _meta: { 'com.runeditrun/scope': scope },
      inputSchema: { required: ['flowId', 'revisionId'], additionalProperties: false },
    })
    const token = await accessToken(door, { scope })
    const otherSubject = await accessToken(door, { scope, sub: randomUUID() })
    expect((await door.tool(tool, target, { token: otherSubject })).status).toBe(401)
    const read = async (args = target) => {
      const before = requests
      const response = await door.tool(tool, args, { token })
      expect(requests).toBe(before)
      expect(errorCode(response)).toBeNull()
      return response.result.structuredContent
    }
    const outcomes = async () => (await read()).offers[0].outcomes
    expect(await read()).toEqual({ _notice: expect.any(String), ...target, cutoff: expect.any(String), testResponses: 0, importedResponses: 0, withoutPayment: 0,
      offers: [{ stepId, mode: 'subscription', interval: 'month', outcomes: [] }] })
    expect(requests).toBe(0)
    expect(errorCode(await door.tool(tool, { flowId }, { token }))).toBe('invalid_arguments')
    expect(errorCode(await door.tool(tool, { flowId, revisionId: live.revision.id }, { token }))).toBe('NOT_FOUND')
    expect((await door.tool(flowName('results'), target, { token })).status).toBe(403)
    await call('record_test_response', { ...target, expected_revision: revisionId, idempotency_key: randomUUID(), answers })
    expect(await read()).toMatchObject({ testResponses: 1, withoutPayment: 0, offers: [{ outcomes: [] }] })
    expect(requests).toBe(0)
    await connect('live')
    priceAmount = 2500
    const input = await start()
    expect((await post('responses', input)).status).toBe(400)
    expect(sessions).toHaveLength(0)
    expect((await ledger()).total).toBe(1)
    expect(await outcomes()).toEqual([])
    priceAmount = 1900
    const failed = await start(), sandbox = await start(), held = await start()
    await new Promise(resolve => setTimeout(resolve, manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000))
    const first = await submit(input)
    expect(first.payment.state).toBe('pending')
    expect((await submit(input)).responseId).toBe(first.responseId)
    expect(sessions).toHaveLength(1)
    expect(sessions[0].get('mode')).toBe('subscription')
    expect(sessions[0].get('line_items[0][price]')).toBe('price_workshop')
    const pending = { environment: 'live', state: 'pending', currency: 'usd', count: 1,
      capturedCents: null, refundedCents: 0, subscriptionStatus: 'unknown' }
    expect(await outcomes()).toEqual([pending])
    const checkout = { id: 'cs_fixture_1', payment_status: 'paid', payment_intent: 'pi_fixture',
      amount_subtotal: 1900, amount_total: 1700, total_details: { amount_discount: 300, amount_tax: 100 } }
    const completed = 'checkout.session.completed'
    expect(await event(completed, checkout, { forged: true })).toBe('invalid-signature')
    expect(await event(completed, checkout, { livemode: false })).toBe('ignored')
    expect(await event(completed, { ...checkout, amount_total: 1900 })).toBe('amount-mismatch')
    expect(await outcomes()).toEqual([pending])
    const invoice = { ...checkout, subscription: 'sub_fixture', invoice: 'in_fixture', payment_intent: null }
    expect(await event(completed, invoice, { id: 'evt_paid' })).toBe('applied')
    expect(await event(completed, invoice, { id: 'evt_paid' })).toBe('duplicate')
    expect(await event('charge.succeeded', { payment_intent: 'pi_fixture',
      payment_method_details: { type: 'card', card: { last4: '1234' } } })).toBe('applied')
    const paid = { ...pending, state: 'paid', capturedCents: 1700 }
    expect(await outcomes()).toEqual([paid])
    const subscription = { id: 'sub_fixture', status: 'active', metadata: { pencil_response: first.responseId, pencil_attempt: '1' } }
    expect(await event('customer.subscription.created', subscription)).toBe('applied')
    expect((await ledger()).responses[0].payment).toMatchObject({ state: 'paid', total: 1700, subscriptionStatus: 'active', methodLast4: '1234' })
    const results = await call('results', target)
    expect(JSON.stringify(results)).not.toMatch(/subscriptionStatus|capturedCents|pi_fixture|cs_fixture/)
    expect(await outcomes()).toEqual([{ ...paid, subscriptionStatus: 'active' }])
    const reader = await accessToken(door, { scope: 'pencil.flows.read pencil.audience.read evidence:read' })
    const denied = await door.tool(tool, target, { token: reader })
    expect(denied.status).toBe(403)
    expect(errorCode(denied)).toBe('insufficient_scope')
    expect(denied.result).toBeUndefined()
    expect((await door.tool(flowName('results'), target, { token: reader })).result.structuredContent).toEqual(results)
    expect(await event('customer.subscription.updated', { ...subscription, status: 'past_due' })).toBe('applied')
    expect(await outcomes()).toEqual([{ ...paid, subscriptionStatus: 'past_due' }])
    expect(await event('customer.subscription.deleted', subscription)).toBe('applied')
    await event('customer.subscription.updated', subscription, { created: seconds() - 60 })
    const canceled = { ...paid, subscriptionStatus: 'canceled' }
    expect(await outcomes()).toEqual([canceled])
    expect((await ledger()).responses[0].payment).toMatchObject({ state: 'paid', subscriptionStatus: 'canceled' })

    for (const amount of [400, 1300]) {
      const refund = { id: 're_' + amount, payment_intent: 'pi_fixture', charge: 'ch_fixture', amount, currency: 'usd', status: 'succeeded' }
      refunds.push(refund)
      const options = { id: 'evt_refund_' + amount }
      expect(await event('refund.created', refund, options)).toBe('applied')
      expect(await event('refund.created', refund, options)).toBe('duplicate')
      const state = amount === 400 ? 'partially_refunded' : 'refunded'
      const refundedCents = amount === 400 ? 400 : 1700
      expect(await outcomes()).toEqual([{ ...canceled, state, refundedCents }])
      expect((await ledger()).responses[0].payment).toMatchObject({ state, refundedAmount: refundedCents })
    }
    const refunded = { ...canceled, state: 'refunded', refundedCents: 1700 }
    const second = await submit(failed)
    await event('customer.subscription.created', { ...subscription, id: 'sub_second',
      metadata: { ...subscription.metadata, pencil_response: second.responseId } })
    expect(await event('checkout.session.async_payment_failed', { id: 'cs_fixture_2' })).toBe('applied')
    const failure = { ...pending, state: 'failed', subscriptionStatus: 'active' }
    expect(await outcomes()).toEqual([failure, refunded])

    // A paid response under review cannot enter the report until released.
    const hidden = await submit({ ...held, honeypot: 'synthetic' })
    expect(hidden.disposition).toBe('quarantined')
    expect(await event(completed, { ...checkout, id: 'cs_fixture_3', payment_intent: 'pi_hidden' })).toBe('applied')
    expect(await outcomes()).toEqual([failure, refunded])
    const responsePath = '/api/app/responses/' + hidden.responseId
    expect((await door.personRequest(responsePath + '/release', { method: 'POST', body: '{}' })).status).toBe(204)
    expect(await outcomes()).toEqual([failure, paid, refunded])
    expect((await door.personRequest(responsePath, { method: 'DELETE', body: '{}' })).status).toBe(204)
    expect(await outcomes()).toEqual([failure, refunded])

    await connect('test')
    await submit(sandbox)
    expect(await event(completed, { ...checkout, id: 'cs_fixture_4', payment_intent: 'pi_test' }, { livemode: false })).toBe('applied')
    const recorded = [{ ...paid, environment: 'test' }, failure, refunded]
    expect(await outcomes()).toEqual(recorded)
    expect((await ledger()).total).toBe(4)

    // Import through the signed-in product. Its historical revision is private to this form.
    const importPost = async (path: string, body: object) => {
      const response = await door.personRequest('/api/app/imports/' + path, { method: 'POST', body: JSON.stringify(body) })
      expect(response.ok).toBe(true)
      return response.json()
    }
    const review = await importPost('review', signupInput)
    let job = await importPost('commit', { ...signupInput, columns: review.columns, plannedAt: review.plannedAt,
      fingerprint: review.fingerprint, acknowledged: true })
    for (let i = 0; job.state !== 'completed' && i < 10; i++) job = await importPost(job.id + '/resume', {})
    expect(job.state).toBe('completed')
    const history = await door.personJson('/api/app/flows/' + review.flowId + '/ledger')
    expect(await call('history', { flowId: review.flowId })).toMatchObject({ publication: null, publications: [], changes: [] })
    const imported = { flowId: review.flowId, revisionId: history.responses[0].revisionId }
    const importedReport = await door.tool(flowName('results'), { flowId: review.flowId },
      { token: await accessToken(door, { scope: 'pencil.flows.read' }) })
    expect(importedReport.result.structuredContent.questions.find(q => q.prompt === 'Company'))
      .toMatchObject({ importedAnswered: 1, summary: { texts: ['Harbor, Inc.'] } })
    expect(JSON.stringify(importedReport.result.structuredContent)).not.toContain('ava@example.test')
    expect(await read(imported)).toEqual({ _notice: expect.any(String), ...imported, cutoff: expect.any(String), importedResponses: 2,
      testResponses: 0, withoutPayment: 0, offers: [] })
    for (const mixed of [{ flowId, revisionId: imported.revisionId }, { flowId: imported.flowId, revisionId }]) {
      expect(errorCode(await door.tool(tool, mixed, { token }))).toBe('NOT_FOUND')
    }

    // Republish the same step as a one-time offer. Retry an expired Checkout
    // under the original submission key, then pay twice from distinct responses.
    const terms = await call('update_step', { ...guard(live.flow.draftVersion), stepId: answers[0].stepId,
      prompt: consent.prompt, required: true, questionSettings: { statement: 'I agree to pay USD 19 once.' } })
    const { products, minimum, maximum, options } = offer.questionSettings.payment
    const changed = await call('update_step', { ...guard(terms.draftVersion), stepId,
      prompt: 'Single pass', required: false, questionSettings: { payment: { products, minimum, maximum, options } } })
    const next = await publish(changed.draftVersion)
    const current = { flowId, revisionId: next.flow.currentPublishedRevisionId }
    const oneTime = async () => (await read(current)).offers[0]
    expect(await oneTime()).toEqual({ stepId, mode: 'one_time', interval: null, outcomes: [] })
    await connect('live')
    const retry = await start(), other = await start()
    await new Promise(resolve => setTimeout(resolve, manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000))
    const original = await submit(retry)
    expect(await event('checkout.session.expired', { id: 'cs_fixture_5' })).toBe('ignored')
    expect(await event('checkout.session.expired', { id: 'cs_fixture_5', status: 'expired', payment_status: 'unpaid' })).toBe('applied')
    expect((await oneTime()).outcomes).toEqual([{ ...pending, state: 'expired', subscriptionStatus: null }])
    expect((await submit(retry)).payment).toEqual({ state: 'expired', endedCheckout: 'cs_fixture_5' })
    expect(sessions).toHaveLength(5)
    expect((await submit({ ...retry, replaceCheckout: 'cs_fixture_5' })).responseId).toBe(original.responseId)
    expect(sessions[5].get('metadata[pencil_attempt]')).toBe('2')
    expect(await event(completed, { ...checkout, id: 'cs_fixture_5' })).toBe('ignored')
    await submit(other)
    for (const n of [6, 7]) {
      expect(await event(completed, { ...checkout, id: 'cs_fixture_' + n, payment_intent: 'pi_' + n })).toBe('applied')
    }
    expect((await oneTime()).outcomes).toEqual([{ ...paid, subscriptionStatus: null, count: 2, capturedCents: 3400 }])
    expect(await outcomes()).toEqual(recorded)

    const agent = randomUUID()
    const grant = await accessToken(door, { scope, act: { sub: agent, name: 'Payment reader', specialist: surface.specialist } })
    expect((await door.tool(tool, target, { token: grant })).result.structuredContent.offers[0].outcomes).toEqual(recorded)
    expect((await door.personRequest('/agents/api/agents/' + agent + '/revoke', { method: 'POST', body: '{}' })).ok).toBe(true)
    expect((await door.tool(tool, target, { token: grant })).status).toBe(401)
    for (const paused of [true, false]) {
      expect((await door.personRequest('/agents/api/pause', { method: 'POST', body: JSON.stringify({ paused }) })).ok).toBe(true)
      if (paused) expect(errorCode(await door.tool(tool, target, { token }))).toBe('agents_paused')
    }
    expect(await outcomes()).toEqual(recorded)

    // Reuse the original scoped credential across policy changes and an adopted signed detach.
    await door.adopt({ ...heldPolicy(), rules: [{ id: 'blocked', class: '*', do: 'blocked' }] })
    expect(errorCode(await door.tool(tool, target, { token }))).toBe('policy_blocked')
    await door.adopt(heldPolicy())
    expect(await outcomes()).toEqual(recorded)
    await door.adopt(heldPolicy(), { revision: door.revision, revoked: { agents: [], consents: [door.consent] } })
    expect((await door.tool(tool, target, { token })).status).toBe(401)
    // A withdrawn consent stays withdrawn under a later policy; only a new connection reads again.
    await door.adopt(heldPolicy())
    expect((await door.tool(tool, target, { token })).status).toBe(401)
    door.consent = randomUUID()
    const renewed = await accessToken(door, { scope })
    expect((await door.tool(tool, target, { token: renewed })).result.structuredContent.offers[0].outcomes).toEqual(recorded)
    await link(2, true)
    expect((await door.tool(tool, target, { token: renewed })).status).toBe(401)
    expect((await ledger()).total).toBe(4)
  })
}, 60_000)
