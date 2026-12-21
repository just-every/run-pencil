// Loopback Stripe API for Worker tests, with Checkout settlement and refund status changes at the network edge.
// Refund creation follows Stripe's documented idempotency: a key replays the first response once the endpoint
// has run, including a 500, answers 409 while that request is still running, and is forgotten once it expires.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { TestProject } from 'vitest/node'

export type StripeRequest = { method: string; path: string; authorization: string | null; idempotencyKey: string | null; version: string | null; form: Record<string, string> }
export type StripeSession = { chargedAt?: number; invoice?:string;subscription?:string; id: string; object: 'checkout.session'; url: string; amount_subtotal: number; total_details: { amount_discount: number; amount_tax: number }; amount_total: number; currency: 'usd'; status: 'open' | 'complete' | 'expired'; payment_status: 'paid' | 'unpaid'; payment_intent: string | null; expires_at: number; livemode: false; client_reference_id: string | null; metadata: Record<string, string>; success_url: string; cancel_url: string }
export type StripeRefundStatus = 'pending' | 'succeeded' | 'failed' | 'canceled'
/** `server-error` and `rate-limited` fail before the endpoint runs, so Stripe keeps no result. `server-error-cached` fails inside it. */
export type StripeRefundMode = StripeRefundStatus | 'server-error' | 'server-error-cached' | 'rate-limited' | 'drop' | 'drop-after-create' | 'slow'
/** `stale` leaves the payment's refunds out of the list, and `omit` leaves out the named ones. `page-error` fails every page after the first.
 * `asOf` serves earlier statuses for the named refunds in this payment's list while the charge stays current. */
export type StripeRefundListMode = { mode: 'ok' | 'stale' | 'page-error'; pageSize?: number; omit?: string[]; asOf?: Record<string, StripeRefundStatus> }
export type StripeRefund = { id: string; object: 'refund'; charge: string; payment_intent: string; amount: number; currency: 'usd'; created: number; status: StripeRefundStatus; metadata: Record<string, string> }
/** A counts pending and succeeded refunds, B counts every refund, and C counts succeeded refunds. */
export type StripeChargeRefundedModel = 'A' | 'B' | 'C'
export type StripeCharge = { id: string; object: 'charge'; payment_intent: string | null; amount_refunded: number }

const activeRefund = (refund: StripeRefund) => refund.status === 'pending' || refund.status === 'succeeded'

function metadataFrom(form: Record<string, string>) {
  return Object.fromEntries(Object.entries(form).flatMap(([name, value]) => {
    const match = /^metadata\[(\w+)\]$/.exec(name)
    return match ? [[match[1], value]] : []
  }))
}

export default async function setup(project: TestProject) {
  const sessions = new Map<string, StripeSession>(), keys = new Map<string, string>(), requests: StripeRequest[] = []
  const prices=new Map<string,{id:string;active:boolean;currency:string;unit_amount:number|null;recurring:{interval:string;interval_count:number}|null;preset?:number}>()
  const refunds = new Map<string, StripeRefund>()
  const refundKeys = new Map<string, { body: string; intent: string; status: number; response: unknown }>()
  const refundKeysRunning = new Set<string>()
  const refundModes = new Map<string, StripeRefundMode>()
  const refundLists = new Map<string, StripeRefundListMode>()
  const chargeRefundedModels = new Map<string, StripeChargeRefundedModel>()
  let origin = ''
  const read = (request: IncomingMessage) => new Promise<string>(resolve => { let body = ''; request.setEncoding('utf8'); request.on('data', chunk => { body += chunk }); request.on('end', () => resolve(body)) })
  const json = (response: ServerResponse, status: number, value: unknown) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
  const refuse = (response: ServerResponse, status: number, message: string) => json(response, status, { error: { type: 'invalid_request_error', message } })
  const intentFor=(session:StripeSession)=>session.payment_intent??(session.invoice?'synthetic-pencil-'+(Number(session.invoice.split('-').at(-1))+1000):null)
  const chargeFor = (session: StripeSession) => `ch_test_${session.id.slice(8)}`
  const refundsFor = (intent: string | null) => [...refunds.values()].filter(refund => !intent || refund.payment_intent === intent)
  const charge = (session: StripeSession): StripeCharge => {
    const intent = intentFor(session)
    const model = intent === null ? 'A' : chargeRefundedModels.get(intent) ?? 'A'
    const rows = intent === null ? [] : refundsFor(intent)
    const counted = model === 'B' ? rows : rows.filter(model === 'C' ? refund => refund.status === 'succeeded' : activeRefund)
    return { id: chargeFor(session), object: 'charge', payment_intent: intent,
      amount_refunded: counted.reduce((sum, refund) => sum + refund.amount, 0) }
  }
  const server = createServer(async (request, response) => {
    const body = await read(request), url = new URL(request.url ?? '/', origin)
    if (url.pathname === '/__control/refund-mode') {
      const { paymentIntent, mode } = JSON.parse(body) as { paymentIntent: string; mode: StripeRefundMode }
      if (mode === 'succeeded') refundModes.delete(paymentIntent)
      else refundModes.set(paymentIntent, mode)
      return json(response, 200, { configured: true })
    }
    if (url.pathname === '/__control/refund-list') {
      const { paymentIntent, ...list } = JSON.parse(body) as StripeRefundListMode & { paymentIntent: string }
      refundLists.set(paymentIntent, list)
      return json(response, 200, { configured: true })
    }
    if (url.pathname === '/__control/charge-refunded-model') {
      const { paymentIntent, model } = JSON.parse(body) as { paymentIntent: string; model: StripeChargeRefundedModel }
      if (model !== 'A' && model !== 'B' && model !== 'C') return refuse(response, 400, 'Unknown charge refund model.')
      chargeRefundedModels.set(paymentIntent, model)
      return json(response, 200, { configured: true })
    }
    if (url.pathname === '/__control/expire-refund-keys') {
      const { paymentIntent } = JSON.parse(body) as { paymentIntent: string }
      for (const [key, saved] of refundKeys) if (saved.intent === paymentIntent) refundKeys.delete(key)
      return json(response, 200, { expired: true })
    }
    if (url.pathname === '/__control/refund-status') {
      const { id, status } = JSON.parse(body) as { id: string; status: Exclude<StripeRefundStatus, 'pending'> }
      const refund = refunds.get(id)
      // A pending refund settles either way, and a succeeded refund can still fail or be cancelled.
      if (!refund || !(refund.status === 'pending' || (refund.status === 'succeeded' && status !== 'succeeded'))) return refuse(response, 400, 'This refund cannot move to that status.')
      const updated = { ...refund, status }
      refunds.set(id, updated)
      return json(response, 200, updated)
    }
    if (url.pathname === '/__control/refund-age') {
      const { id, seconds } = JSON.parse(body) as { id: string; seconds: number }, refund = refunds.get(id)
      if (!refund) return refuse(response, 400, 'No such refund.')
      refunds.set(id, { ...refund, created: refund.created - seconds })
      return json(response, 200, { backdated: true })
    }
    if (url.pathname === '/__control/reset') {
      sessions.clear(); keys.clear(); refunds.clear(); refundKeys.clear(); refundModes.clear(); refundLists.clear(); chargeRefundedModels.clear(); requests.length = 0
      return json(response, 200, { reset: true })
    }
    if (url.pathname === '/__control/state') return json(response, 200, { requests, sessions: Object.fromEntries(sessions), refunds: [...refunds.values()] })
    const control = /^\/__control\/(complete|expire)\/(cs_test_\w+)$/.exec(url.pathname)
    if (control) {
      const session = sessions.get(control[2])
      if (!session || session.status !== 'open') return refuse(response, 400, 'This Checkout Session is not open.')
      Object.assign(session, control[1] === 'complete' ? { status: 'complete', payment_status: 'paid', chargedAt: Math.floor(Date.now() / 1000), payment_intent: session.subscription?null:`pi_test_${session.id.slice(8)}` } : { status: 'expired' })
      return json(response, 200, session)
    }
    const form = Object.fromEntries(new URLSearchParams(body)), key = request.headers['idempotency-key'] as string | undefined
    requests.push({ method: request.method ?? '', path: url.pathname + url.search, authorization: request.headers.authorization ?? null, idempotencyKey: key ?? null, version: (request.headers['stripe-version'] as string | undefined) ?? null, form })
    if (!/^Bearer (?:rk|sk)_test_\w+$/.test(request.headers.authorization ?? '')) return refuse(response, 401, 'Invalid API Key provided.')
    if(request.method==='GET' && url.pathname.startsWith('/v1/invoices/')) {
      const session=[...sessions.values()].find(row=>row.invoice===decodeURIComponent(url.pathname.split('/').at(-1)!))
      if(!session)return refuse(response,404,'Unknown invoice.')
      return json(response,200,{subscription:session.subscription,amount_paid:session.amount_total,currency:'usd',payment_intent:intentFor(session)})
    }
    if(request.method==='GET' && url.pathname.startsWith('/v1/prices/')) {
      const id=decodeURIComponent(url.pathname.split('/').at(-1)!)
      if(!['synthetic-pencil-1','synthetic-pencil-2'].includes(id))return refuse(response,404,'Unknown price.')
      const price={id,active:true,currency:'usd',unit_amount:4000,recurring:{interval:id==='synthetic-pencil-2'?'year':'month',interval_count:1}}
      prices.set(id,price);return json(response,200,price)
    }
    if(request.method==='POST' && url.pathname==='/v1/prices') {
      const id=`synthetic-pencil-${1000+prices.size}`
      const price={id,active:true,currency:'usd',unit_amount:null,recurring:null,preset:Number(form['custom_unit_amount[preset]'])}
      prices.set(id,price);return json(response,200,price)
    }
    if (url.pathname === '/v1/refunds' && request.method === 'POST') {
      const amount = Number(form.amount), intent = form.payment_intent
      const mode = refundModes.get(intent) ?? 'succeeded'
      if (mode === 'rate-limited') return json(response, 429, { error: { type: 'rate_limit_error', message: 'Too many requests.' } })
      const replay = key && refundKeys.get(key)
      if (replay) return replay.body === body ? json(response, replay.status, replay.response)
        : json(response, 400, { error: { type: 'idempotency_error', message: 'This idempotency key was used with different parameters.' } })
      if (key && refundKeysRunning.has(key)) return json(response, 409, { error: { type: 'idempotency_error', code: 'idempotency_key_in_use', message: 'A request with this key is still running.' } })
      if (mode === 'server-error') return json(response, 503, { error: { message: 'synthetic-pencil-c47-6' } })
      if (mode === 'drop') return request.socket.destroy()
      if (key) refundKeysRunning.add(key)
      try {
        const save = (status: number, value: unknown) => { if (key) refundKeys.set(key, { body, intent, status, response: value }); return value }
        if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 300))
        if (mode === 'server-error-cached') return json(response, 500, save(500, { error: { type: 'api_error', message: 'synthetic-pencil-c47-7' } }))
        const session = [...sessions.values()].find(row => row.payment_status === 'paid' && intentFor(row) === intent)
        // Pending and succeeded refunds reserve the capture regardless of how the charge reports them.
        const reserved = refundsFor(intent).filter(activeRefund).reduce((sum, refund) => sum + refund.amount, 0)
        if (!session || !Number.isSafeInteger(amount) || amount < 1 || reserved + amount > session.amount_total) return refuse(response, 400, 'Refund exceeds capture.')
        const refund: StripeRefund = {
          id: `re_test_${crypto.randomUUID().replaceAll('-', '')}`, object: 'refund', charge: chargeFor(session), amount, payment_intent: intent, currency: 'usd',
          created: Math.floor(Date.now() / 1000), status: mode === 'drop-after-create' || mode === 'slow' ? 'succeeded' : mode,
          metadata: metadataFrom(form),
        }
        refunds.set(refund.id, refund)
        save(200, refund)
        if (mode === 'drop-after-create') return request.socket.destroy()
        return json(response, 200, refund)
      } finally { if (key) refundKeysRunning.delete(key) }
    }
    if (request.method === 'GET' && url.pathname.startsWith('/v1/charges/')) {
      const id = decodeURIComponent(url.pathname.split('/').at(-1)!)
      const session = [...sessions.values()].find(row => row.payment_status === 'paid' && chargeFor(row) === id)
      if (!session) return refuse(response, 404, 'No such charge.')
      return json(response, 200, charge(session))
    }
    if (request.method === 'GET' && url.pathname === '/v1/refunds' && url.searchParams.has('payment_intent')) {
      // One payment's refunds, newest first, in pages as Stripe returns them.
      const intent = url.searchParams.get('payment_intent')!, list = refundLists.get(intent) ?? { mode: 'ok' as const }
      const after = url.searchParams.get('starting_after'), size = Math.min(Number(url.searchParams.get('limit') ?? 10), list.pageSize ?? 100)
      if (list.mode === 'page-error' && after) return json(response, 500, { error: { type: 'api_error', message: 'synthetic-pencil-c47-8' } })
      const rows = list.mode === 'stale' ? [] : refundsFor(intent).filter(refund => !list.omit?.includes(refund.id)).reverse()
      const start = after ? rows.findIndex(refund => refund.id === after) + 1 : 0
      const data = rows.slice(start, start + size).map(refund => {
        const status = list.asOf?.[refund.id]
        return status === undefined ? refund : { ...refund, status }
      })
      return json(response, 200, { object: 'list', data, has_more: start + size < rows.length })
    }
    if(request.method==='GET' && ['/v1/charges','/v1/refunds'].includes(url.pathname)) {
      // Stripe lists objects created inside the requested window, newest first.
      const from = Number(url.searchParams.get('created[gte]') ?? 0), to = Number(url.searchParams.get('created[lt]') ?? Infinity)
      const rows = (url.pathname === '/v1/refunds' ? refundsFor(null)
        : [...sessions.values()].filter(row => row.payment_status === 'paid').map(row => ({
          ...charge(row), amount: row.amount_total, amount_captured: row.amount_total, paid: true, captured: true,
          status: 'succeeded', currency: 'usd', livemode: false, created: row.chargedAt!,
        }))).filter(row => row.created >= from && row.created < to).sort((a, b) => b.created - a.created)
      const after = url.searchParams.get('starting_after'), size = Number(url.searchParams.get('limit') ?? 10)
      const start = after ? rows.findIndex(row => row.id === after) + 1 : 0
      if (after && !start) return refuse(response, 400, 'Unknown cursor.')
      return json(response, 200, { data: rows.slice(start, start + size), has_more: start + size < rows.length })
    }
    if (request.method === 'GET' && url.pathname === '/v1/checkout/sessions') return json(response, 200, { object: 'list', data: [...sessions.values()].slice(0, Number(url.searchParams.get('limit') ?? 10)) })
    const expire = /^\/v1\/checkout\/sessions\/(cs_test_\w+)\/expire$/.exec(url.pathname), one = /^\/v1\/checkout\/sessions\/(cs_test_\w+)$/.exec(url.pathname)
    if (request.method === 'POST' && expire) {
      const session = sessions.get(expire[1])
      if (!session) return refuse(response, 404, 'No such checkout.session.')
      if (session.status !== 'open') return refuse(response, 400, 'Only Checkout Sessions with a status of open can be expired.')
      session.status = 'expired'
      return json(response, 200, session)
    }
    if (request.method === 'GET' && one) return sessions.has(one[1]) ? json(response, 200, sessions.get(one[1])) : refuse(response, 404, 'No such checkout.session.')
    if (request.method !== 'POST' || url.pathname !== '/v1/checkout/sessions') return refuse(response, 404, 'Unrecognized request URL.')
    if (key && keys.has(key)) return json(response, 200, sessions.get(keys.get(key)!))
    let amount = 0
    for (let index = 0; form[`line_items[${index}][quantity]`] !== undefined; index++) {
      const price=prices.get(form[`line_items[${index}][price]`])
      if(price) {amount+=(price.unit_amount??price.preset!)*Number(form[`line_items[${index}][quantity]`]);continue}
      if (form[`line_items[${index}][price_data][currency]`] !== 'usd' || !form[`line_items[${index}][price_data][product_data][name]`]) return refuse(response, 400, 'Each line item needs a USD price and a product name.')
      amount += Number(form[`line_items[${index}][price_data][unit_amount]`]) * Number(form[`line_items[${index}][quantity]`])
    }
    if (!['payment','subscription'].includes(form.mode) || !form.success_url || !form.cancel_url || amount < 50) return refuse(response, 400, 'A payment-mode session needs success and cancel URLs and at least $0.50.')
    const id = `cs_test_${sessions.size + 1}${Math.random().toString(36).slice(2, 8)}`
    const session: StripeSession = { ...(form.mode==='subscription'?{subscription:`synthetic-pencil-${sessions.size+100}`,invoice:`synthetic-pencil-${sessions.size+1000}`} : {}),id, object: 'checkout.session', url: `${origin}/pay/${id}`, amount_subtotal: amount, total_details: { amount_discount: 0, amount_tax: 0 }, amount_total: amount, currency: 'usd', status: 'open', payment_status: 'unpaid', payment_intent: null,
      expires_at: Math.floor(Date.now() / 1000) + 86_400, livemode: false, client_reference_id: form.client_reference_id ?? null,
      metadata: metadataFrom(form), success_url: form.success_url, cancel_url: form.cancel_url }
    sessions.set(id, session)
    if (key) keys.set(key, id)
    return json(response, 200, session)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  project.provide('stripeReceiverOrigin', origin)
  return () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) })
}

declare module 'vitest' {
  export interface ProvidedContext { stripeReceiverOrigin: string }
}
