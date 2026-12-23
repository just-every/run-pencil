import { createHmac, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { signedWorker } from './helpers/signed-worker'
import { workshop } from './helpers/checkout'

contract(['PAY-001', 'RESP-009'], 'the paid last place ends the other open checkouts, and one already paid still counts', async () => {
  const references = new Map<string, URLSearchParams>(), expired: string[] = [], alreadyPaid = new Set<string>()
  const session = (id: string, status = 'open', payment_status = 'unpaid') => Response.json({ id, status, payment_status, livemode: false,
    url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
  const worker = await signedWorker(async request => {
    const url = new URL(request.url)
    if (url.origin !== 'https://api.stripe.com') throw Error('Unexpected destination')
    if (url.pathname === '/v1/checkout/sessions') {
      const id = 'cs_place_' + (references.size + 1)
      references.set(id, new URLSearchParams(await request.text()))
      return session(id)
    }
    const id = url.pathname.match(/^\/v1\/checkout\/sessions\/(cs_\w+)(?:\/expire)?$/)![1]
    if (alreadyPaid.has(id)) return request.method === 'POST' ? new Response(null, { status: 400 }) : session(id, 'complete', 'paid')
    expired.push(id)
    return session(id, 'expired')
  })
  const { api, door } = worker
  try {
    const { base, path, start, webhookSecret } = await workshop(worker)
    const pay = async (id: string) => {
      const created = seconds(), reference = references.get(id)!
      const body = JSON.stringify({ id: 'evt_' + randomUUID(), created, type: 'checkout.session.completed', livemode: false, data: { object: { id, payment_status: 'paid',
        payment_intent: 'pi_' + id, amount_subtotal: 1900, amount_total: 1900, client_reference_id: reference.get('client_reference_id') } } })
      const reply = await door.request('/api/public/payments/stripe', { method: 'POST', body, headers: { 'Content-Type': 'application/json',
        'Stripe-Signature': 't=' + created + ',v1=' + createHmac('sha256', webhookSecret).update(created + '.' + body).digest('hex') } })
      return (await reply.json()).outcome
    }
    const { flow } = await api(path + '/draft')
    await api(path + '/publish', { expectedVersion: flow.draftVersion, targetCompletedResponses: 2 })
    const guests = await Promise.all(Array.from({ length: 4 }, () => start()))
    await new Promise(resolve => setTimeout(resolve, 5100))
    const orders = await Promise.all(guests.map(guest => api(base + '/responses', guest)))
    const [first, last, waiting, quick] = orders.map(order => order.payment.checkoutSessionId as string)
    expect(await pay(first)).toBe('applied')
    expect(expired).toEqual([])
    alreadyPaid.add(quick)
    expect(await pay(last)).toBe('applied')
    expect(expired).toEqual([waiting])
    const states = async () => Object.fromEntries((await api('/api/app/payments')).payments.map((row: { responseId: string; state: string }) => [row.responseId, row.state]))
    const [a, b, c, d] = orders.map(order => order.responseId as string)
    expect(await states()).toEqual({ [a]: 'paid', [b]: 'paid', [c]: 'cancelled', [d]: 'pending' })
    // Money taken before Stripe could be asked is never hidden.
    expect(await pay(quick)).toBe('applied')
    expect(await states()).toMatchObject({ [c]: 'cancelled', [d]: 'paid' })
  } finally { await worker.runtime.dispose() }
}, 60_000)
