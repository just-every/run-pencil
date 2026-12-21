import { createHmac, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { signedWorker } from './helpers/signed-worker'
import { workshop } from './helpers/checkout'

contract(['PAY-001', 'RESP-008', 'RESP-012'], 'one checkout survives overlap, lost replies, explicit end and racing settlement', async () => {
  const mail: string[] = [], creates: { key: string | null; body: string }[] = [], expiries: string[] = []
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  let create = async (id: string) => {
    started.resolve()
    await release.promise
    return new Response(null, { status: 502 })
  }
  let expire = async (id: string, method: string) => Response.json({ id, status: 'open' })
  const worker = await signedWorker(async request => {
    if (request.url === 'https://mail.example.test/api/managed-mail/send') {
      mail.push((await request.json()).text)
      return new Response(null, { status: 202 })
    }
    const url = new URL(request.url)
    if (url.origin !== 'https://api.stripe.com') throw Error('Unexpected destination')
    if (url.pathname === '/v1/checkout/sessions' && request.method === 'POST') {
      const key = request.headers.get('Idempotency-Key')
      creates.push({ key, body: await request.text() })
      return create('cs_local_' + (creates.findIndex(row => row.key === key) + 1))
    }
    const match = url.pathname.match(/^\/v1\/checkout\/sessions\/(cs_\w+)(?:\/expire)?$/)
    if (!match) throw Error('Unexpected provider request')
    expiries.push(match[1])
    return expire(match[1], request.method)
  })
  const { door, api } = worker
  try {
    const { base, path, start, webhookSecret, connect, fixtureKey } = await workshop(worker)
    const post = (suffix: string, data: object) => door.request(base + suffix, { method: 'POST', body: JSON.stringify(data),
      headers: { Origin: 'https://forms.example.test', 'Content-Type': 'application/json' } })
    const refused = async (suffix: string, data: object, proven = false) => {
      const result = await post(suffix, data)
      expect([400, 404]).toContain(result.status)
      const body = await result.json()
      expect(body.message).toMatch(/do not pay again/i)
      expect(Object.keys(body).sort()).toEqual(proven ? ['error', 'message', 'supportCode'] : ['error', 'message'])
      if (proven) expect(body.supportCode).toMatch(/^PC-[A-F0-9]{32}$/)
      return body.supportCode
    }
    const event = async (id: string, reference?: URLSearchParams, expired = false) => {
      const created = seconds(), event = 'evt_' + randomUUID()
      const body = JSON.stringify({ id: event, created, type: expired ? 'checkout.session.expired' : 'checkout.session.completed', livemode: false, data: { object: {
        id, ...(expired ? { payment_status: 'unpaid', status: 'expired' } : { payment_status: 'paid', payment_intent: 'pi_' + id, amount_subtotal: 1900, amount_total: 1900 }),
        ...(reference && { client_reference_id: reference.get('client_reference_id'), metadata: {
          pencil_response: reference.get('metadata[pencil_response]'), pencil_attempt: reference.get('metadata[pencil_attempt]') } }),
      } } })
      const signature = createHmac('sha256', webhookSecret).update(created + '.' + body).digest('hex')
      const reply = await door.request('/api/public/payments/stripe', { method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + created + ',v1=' + signature } })
      return (await reply.json()).outcome
    }
    const clock = (h: number) => new Date(Date.now() + h * 3600_000).toISOString().slice(11, 16)
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(-2), sendingWindowEnd: clock(2) }, 'PUT')
    const { id } = await api('/api/app/distribution/contacts', { name: 'Guest', email: 'guest@example.test' })
    await api(path + '/distribution', { contactIds: [id], commandKey: randomUUID() })
    const invitation = mail[0].match(/\/i\/([a-f0-9]+)/)![1]
    const first = await start(invitation), second = await start(invitation)
    const anonymous = await start(), delayed = await start(), old = await start()
    const submit = (input: object) => api(base + '/responses', input)
    const session = (id: string, status = 'open') => ({ id, status, payment_status: 'unpaid', livemode: false,
      url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
    const back = (i: number) => new URL(new URLSearchParams(creates[i].body).get('cancel_url')!).searchParams.get('payment-key')!
    const handle = (i: number) => ({ kind: 'return', token: back(i) })
    await new Promise(resolve => setTimeout(resolve, 5100))
    const pending = refused('/responses', first, true)
    await started.promise
    expect(await event('cs_unrelated', new URLSearchParams(creates[0].body), true)).toBe('session-unconfirmed')
    await refused('/responses', second)
    await refused('/responses', { ...first, idempotencyKey: randomUUID() })
    await refused('/responses', first, true)
    expect(creates).toHaveLength(1)
    expect(expiries).toEqual([])
    release.resolve()
    const lostCode = await pending
    await worker.restart()
    await connect('rk_test_' + randomUUID().replaceAll('-', ''))
    await refused('/responses', first, true)
    expect(creates).toHaveLength(1)
    await connect(fixtureKey)
    create = async id => Response.json(session(id))
    const original = await submit(first)
    expect(creates[0].key && creates[0].key === creates[1].key && creates[0].body === creates[1].body).toBe(true)
    expect(creates[0].body.includes('pause')).toBe(false)
    expect((await api('/api/app/payments')).payments).toHaveLength(1)
    expect(original.supportCode).toBe(lostCode)
    const current = original.payment.checkoutSessionId
    const { sessionId, sessionToken } = first
    await api(base + '/resume/reminder', { kind: 'checkout', invitationToken: invitation, sessionId, sessionToken, checkoutSessionId: current })
    expect(await api(base + '/resume/reminder', { kind: 'withdraw', invitationToken: invitation })).toEqual({ cancelled: true })
    expect((await submit(first)).payment.checkoutUrl === original.payment.checkoutUrl).toBe(true)
    const visit = () => api(base + '/payments/return', { token: back(0), outcome: 'cancel' })
    expect(await visit()).toEqual({ state: 'unconfirmed', canEnd: true, supportCode: lostCode })
    await refused('/payments/end', { kind: 'return', token: invitation })
    await refused('/payments/end', { kind: 'reminder', token: back(0) })
    expect(expiries).toEqual([])
    for (const invalid of [session('cs_other', 'expired'), session(current), { ...session(current, 'expired'), payment_status: 'paid' }]) {
      expire = async () => Response.json(invalid)
      await refused('/payments/end', handle(0))
    }
    await worker.restart()
    await refused('/responses', first, true)
    await refused('/responses', { ...second, replaceCheckout: current })
    expect(creates).toHaveLength(2)
    expire = async (id, method) => method === 'POST' ? new Response(null, { status: 400 }) : Response.json(session(id, 'expired'))
    expect(await api(base + '/payments/end', handle(0))).toEqual({ state: 'cancelled' })
    expect(expiries).toEqual(Array(5).fill(current))
    expect((await submit(first)).payment).toEqual({ state: 'cancelled', endedCheckout: current })
    expect((await visit()).answers).toEqual(first.answers)
    expect(creates).toHaveLength(2)
    const next = await submit({ ...second, replaceCheckout: current })
    expect(next.responseId).toBe(original.responseId)
    expect(next.payment.checkoutSessionId).not.toBe(current)
    await refused('/responses', { ...second, replaceCheckout: 'cs_unrelated' })
    await refused('/payments/end', handle(0))
    await refused('/payments/return', { token: back(0), outcome: 'cancel' })
    expect(expiries).toHaveLength(5)

    // The provider answers expiry after the matching signed capture committed.
    expire = async id => {
      await refused('/payments/end', handle(2))
      await refused('/responses', { ...second, replaceCheckout: current }, true)
      await event(id)
      return Response.json(session(id, 'expired'))
    }
    expect(await api(base + '/payments/end', handle(2))).toEqual({ state: 'paid' })
    expect((await submit({ ...second, replaceCheckout: current })).payment).toEqual({ state: 'paid' })
    expect(await event(current)).toBe('ignored')
    expect((await api('/api/app/payments')).payments[0]).toMatchObject({ state: 'paid', conflict: expect.stringMatching(/^evt_/) })

    const bundle = await api('/api/app/privacy/export', { identifier: 'guest@example.test' })
    expect(bundle.checkoutAttempts.map((row: { checkoutSessionId: string }) => row.checkoutSessionId)).toEqual([current, next.payment.checkoutSessionId])
    expect(JSON.stringify(bundle.checkoutAttempts)).not.toMatch(/hash|token|url|claim/i)
    expect(JSON.stringify(bundle)).not.toContain(original.supportCode)
    expect(JSON.stringify(bundle)).not.toContain(next.supportCode)
    const separate = await submit(anonymous)
    expect(separate.responseId).not.toBe(next.responseId)
    expect((await submit(anonymous)).payment.checkoutUrl === separate.payment.checkoutUrl).toBe(true)
    create = async id => {
      await event(id, new URLSearchParams(creates.at(-1)!.body))
      return Response.json(session(id))
    }
    expect((await submit(delayed)).payment).toEqual({ state: 'paid' })
    create = async () => new Response(null, { status: 502 })
    await refused('/responses', old, true)
    const db = await worker.runtime.getD1Database('DB')
    await db.prepare("UPDATE checkout_attempts SET started_at='2000-01-01T00:00:00.000Z' WHERE session_id IS NULL").run()
    await worker.restart()
    await refused('/responses', old, true)
    expect(creates).toHaveLength(6)
    expect(expiries).toHaveLength(6)
    expect((await api('/api/app/payments')).payments).toHaveLength(4)
  } finally { release.resolve(); await worker.runtime.dispose() }
}, 90_000)
