import { createHmac, randomUUID } from 'node:crypto'
import type { signedWorker } from './signed-worker'

type Page = { id: string; form: URLSearchParams; body: string; expires: number; status: 'open' | 'complete' | 'expired'; payment: 'unpaid' | 'paid'; paidAt?: number; bankRefused?: boolean
  /** What Stripe's records say differently about this page when it is read, not in its signed event. */
  odd?: { session?: object; charge?: object; charges?: object[]; refunds?: object[] } }

/** Stripe Checkout as an order meets it: every page keeps its own state by the clock of the test, and Stripe's own rules
 * hold. A page ends 30 minutes to 24 hours after it was made, a finished one cannot be ended, and a key repeats one request. */
export function stripePages() {
  const pages = new Map<string, Page>(), keys = new Map<string, Page>(), refunds: Array<{ intent: string; amount: number }> = [], unreachable = new Set<string>()
  const now = () => Math.floor(Date.now() / 1000)
  const settle = (page: Page) => { if (page.status === 'open' && now() >= page.expires) page.status = 'expired'; return page }
  const view = (page: Page) => Response.json({ id: page.id, status: settle(page).status, payment_status: page.payment, livemode: false,
    url: page.status === 'open' ? 'https://checkout.stripe.com/c/pay/' + page.id : null, expires_at: page.expires, client_reference_id: page.form.get('client_reference_id'),
    metadata: { pencil_response: page.form.get('metadata[pencil_response]'), pencil_attempt: page.form.get('metadata[pencil_attempt]') }, subscription: null, invoice: null,
    payment_intent: page.status === 'complete' ? 'pi_' + page.id : null, amount_subtotal: amount(page), amount_total: amount(page), currency: 'usd', ...page.odd?.session })
  const refused = () => Response.json({ error: { type: 'invalid_request_error' } }, { status: 400 })
  const amount = (page: Page) => Number(page.form.get('line_items[0][price_data][unit_amount]')) * Number(page.form.get('line_items[0][quantity]'))
  return {
    pages, refunds, unreachable,
    async fetch(request: Request) {
      const url = new URL(request.url)
      if (url.origin !== 'https://api.stripe.com') throw Error('Unexpected destination')
      if (url.pathname === '/v1/checkout/sessions') {
        const body = await request.text(), key = request.headers.get('Idempotency-Key')!, prior = keys.get(key)
        if (prior) return prior.body === body ? view(prior) : refused()
        const form = new URLSearchParams(body), expires = Number(form.get('expires_at') ?? now() + 86_400)
        if (expires < now() + 1800 || expires > now() + 86_400) return refused()
        const page: Page = { id: 'cs_page_' + (pages.size + 1), form, body, expires, status: 'open', payment: 'unpaid' }
        pages.set(page.id, page); keys.set(key, page)
        return view(page)
      }
      if (url.pathname === '/v1/refunds' && request.method === 'POST') {
        const form = new URLSearchParams(await request.text()), intent = form.get('payment_intent')!
        refunds.push({ intent, amount: Number(form.get('amount')) })
        return Response.json({ id: 're_' + refunds.length, charge: 'ch_' + intent, payment_intent: intent, amount: Number(form.get('amount')), currency: 'usd', status: 'succeeded',
          created: now(), metadata: { pencil_refund_attempt: form.get('metadata[pencil_refund_attempt]') } })
      }
      if (url.pathname === '/v1/refunds' && unreachable.has('refunds')) return new Response(null, { status: 503 })
      if (url.pathname === '/v1/refunds') return Response.json({ has_more: false, data: refunds.flatMap((refund, i): object[] => refund.intent !== url.searchParams.get('payment_intent') ? []
        : [{ id: 're_' + (i + 1), charge: 'ch_' + refund.intent, payment_intent: refund.intent, amount: refund.amount, currency: 'usd', status: 'succeeded', created: now(), metadata: {} }]).concat(pages.get(url.searchParams.get('payment_intent')!.slice(3))?.odd?.refunds ?? []) })
      if (url.pathname === '/v1/charges') {
        const intent = url.searchParams.get('payment_intent')!, page = pages.get(intent.slice(3))!, status = page.payment === 'paid' ? 'succeeded' : page.bankRefused ? 'failed' : 'pending'
        if (unreachable.has(page.id)) return new Response(null, { status: 503 })
        return Response.json({ data: [{ id: 'ch_' + intent, payment_intent: intent, created: page.paidAt, livemode: false, currency: 'usd', status, paid: status === 'succeeded', captured: true, disputed: false, amount: amount(page), amount_captured: status === 'succeeded' ? amount(page) : 0,
          amount_refunded: refunds.filter(refund => refund.intent === intent).reduce((sum, refund) => sum + refund.amount, 0), payment_method_details: { type: 'card', card: { last4: '4242' } }, ...page.odd?.charge }, ...page.odd?.charges ?? []], has_more: false })
      }
      if (url.pathname.startsWith('/v1/charges/ch_')) {
        const id = url.pathname.slice('/v1/charges/'.length), intent = id.slice(3)
        return Response.json({ id, payment_intent: intent, amount_refunded: refunds.filter(refund => refund.intent === intent).reduce((sum, refund) => sum + refund.amount, 0) })
      }
      const [, id, end] = url.pathname.match(/^\/v1\/checkout\/sessions\/(cs_\w+)(\/expire)?$/)!
      if (unreachable.has(id)) return new Response(null, { status: 503 })
      const page = settle(pages.get(id)!)
      if (end) { if (page.status !== 'open') return refused(); page.status = 'expired' }
      return view(page)
    },
    /** The buyer presses Pay. Stripe takes the order only while the page is open. A bank payment is paid days later. */
    pay(id: string, payment: Page['payment'] = 'paid') {
      const page = settle(pages.get(id)!)
      if (page.status !== 'open') return false
      page.status = 'complete'; page.payment = payment; page.paidAt = now()
      return true
    },
    /** Stripe's signed message about the page, as a request to the webhook. It names the time of the payment, however late it comes. */
    event(id: string, secret: string, type = 'checkout.session.completed') {
      const page = pages.get(id)!, created = now(), at = page.payment === 'paid' && page.paidAt ? page.paidAt : created
      const body = JSON.stringify({ id: 'evt_' + randomUUID(), created: at, type, livemode: false, data: { object: { id, status: settle(page).status, payment_status: page.payment,
        payment_intent: page.status === 'complete' ? 'pi_' + id : null, amount_subtotal: amount(page), amount_total: amount(page), client_reference_id: page.form.get('client_reference_id') } } })
      return { method: 'POST', body, headers: { 'Content-Type': 'application/json',
        'Stripe-Signature': 't=' + created + ',v1=' + createHmac('sha256', secret).update(created + '.' + body).digest('hex') } }
    },
  }
}

export async function workshop({ api, door }: Awaited<ReturnType<typeof signedWorker>>) {
  const webhookSecret = 'whsec_' + randomUUID()
  const connect = (secretKey: string) => api('/api/app/connections/payment', { secretKey, webhookSecret }, 'PUT')
  const fixtureKey = 'rk_test_' + randomUUID().replaceAll('-', '')
  await connect(fixtureKey)
  const tools = (await door.mcp('tools/list')).result.tools
  const examples = tools.find((tool: { name: string }) => tool.name === 'pencil.flows.add_step').inputSchema.properties.step.examples
  const { id } = await api('/api/app/flows', { title: 'Workshop', slug: 'workshop' })
  const path = '/api/app/flows/' + id, base = '/api/public/flows/workshop'
  const draft = () => api(path + '/draft')
  for (const step of [{ kind: 'question', questionType: 'short_text', prompt: 'Notes', required: false }, ...examples]) {
    await api(path + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
  }
  const { steps, flow } = await draft()
  await api(path + '/publish', { expectedVersion: flow.draftVersion })
  const start = async (invitationToken?: string) => {
    const { sessionId, sessionToken, loadTime } = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
    return { sessionId, sessionToken, loadTime, invitationToken, idempotencyKey: randomUUID(),
      answers: [{ stepId: steps[0].id, value: 'Please pause my order' }, { stepId: steps[1].id, value: true }] }
  }
  return { path, base, start, webhookSecret, connect, fixtureKey }
}
