import { randomUUID, webcrypto } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { emittedWorker } from './helpers/emitted-worker.mjs'
import { createProtocol, errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { accessToken, heldPolicy, seconds, signJws } from '../src/base/agent-door/conformance/crypto.mjs'
import surface from '../agent-surface.json'

const origin = 'https://forms.example.test'
const relay = 'https://mail.example.test/api/managed-mail/send'
const email = 'owner@example.test'
const flowName = (verb: string) => 'pencil.flows.' + verb

contract(['PAY-001', 'FLOW-006'], 'a discovered fixed offer reaches the approved public revision and stops before unconfigured Checkout', async () => {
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
  let outbound = 0
  const runtime = await emittedWorker(bindings, async () => {
    outbound++
    throw new Error('No provider requests permitted')
  })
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
    const call = async (verb: string, args: object) => {
      const answer = await door.tool(flowName(verb), args)
      expect(errorCode(answer), verb).toBeNull()
      expect(answer.result?.structuredContent, verb).toBeDefined()
      return answer.result.structuredContent
    }
    const tools = (await door.mcp('tools/list')).result.tools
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
    const refused = await door.tool(publish, versioned(invalid.draftVersion))
    expect(refused.result?.resultType).toBe('input_required')
    expect((await door.decideApproval(refused)).body.approval).toMatchObject({ state: 'refused', code: 'VALIDATION_ERROR' })
    expect((await read()).flow.currentPublishedRevisionId).toBe(revisionId)
    const close = await door.tool(flowName('close'), { flowId, expected_revision: invalid.draftVersion + ':open', idempotency_key: randomUUID() })
    expect(close.result?.resultType).toBe('input_required')
    expect((await door.decideApproval(close)).body.approval.state).toBe('executed')
    expect((await read()).flow.status).toBe('closed')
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
    expect((await door.personJson('/api/app/flows/' + flowId + '/draft')).steps).toHaveLength(4)
    expect(outbound).toBe(0)
  } finally { await runtime.dispose() }
}, 60_000)
