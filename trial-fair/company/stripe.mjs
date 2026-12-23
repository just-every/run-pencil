// The card company, as far as Pencil and a buyer can see it. Everything it does is in one ledger file.
import { createHmac, randomUUID } from 'node:crypto'

export function cardCompany({ book, now, deliver, keys, log }) {
  book.sessions ??= {}; book.refunds ??= []; book.events ??= []
  const seconds = () => Math.floor(now() / 1000)
  const refuse = (status, message, code) => Response.json({ error: { type: 'invalid_request_error', code, message } }, { status })
  const view = s => ({ id: s.id, object: 'checkout.session', status: s.status, payment_status: s.paid ? 'paid' : 'unpaid', livemode: true, amount_total: s.amount, amount_subtotal: s.amount,
    currency: 'usd', url: s.status === 'open' ? s.url : null, expires_at: s.expires, client_reference_id: s.reference, metadata: s.metadata, payment_intent: s.intent ?? null,
    customer_details: s.email ? { email: s.email } : null, total_details: { amount_discount: 0, amount_tax: 0 } })
  const refundsOf = intent => book.refunds.filter(r => r.payment_intent === intent)
  async function send(event) {
    const created = seconds(), body = JSON.stringify(event)
    const signature = createHmac('sha256', keys.webhookSecret).update(created + '.' + body).digest('hex')
    const reply = await deliver(body, `t=${created},v1=${signature}`)
    event.delivered = reply.ok; event.reply = reply.text
    return reply.ok
  }
  const announce = async (type, object, request) => {
    const event = { id: 'evt_' + randomUUID().replaceAll('-', ''), object: 'event', type, created: seconds(), livemode: true, data: { object: structuredClone(object) }, ...(request && { request: { idempotency_key: request } }) }
    book.events.push(event)
    await send(event)
  }
  const charge = s => ({ id: s.charge, object: 'charge', payment_intent: s.intent, amount: s.amount, amount_captured: s.amount, currency: 'usd', livemode: true, paid: true, captured: true, status: 'succeeded', created: s.paidAt,
    amount_refunded: refundsOf(s.intent).reduce((n, r) => n + r.amount, 0), payment_method_details: { type: 'card', card: { last4: '4242' } } })
  return {
    async api(request) {
      const { pathname, searchParams } = new URL(request.url), form = new URLSearchParams(request.method === 'POST' ? await request.text() : '')
      if (request.headers.get('Authorization') !== 'Bearer ' + keys.secretKey) return refuse(401, 'Invalid API Key provided', 'api_key_invalid')
      const key = request.headers.get('Idempotency-Key')
      if (request.method === 'POST' && pathname === '/v1/checkout/sessions') {
        const same = Object.values(book.sessions).find(s => s.key === key && key)
        if (same) return Response.json(view(same))
        const lines = []
        for (let i = 0; form.has(`line_items[${i}][quantity]`); i++) lines.push({ name: form.get(`line_items[${i}][price_data][product_data][name]`), unit: Number(form.get(`line_items[${i}][price_data][unit_amount]`)), quantity: Number(form.get(`line_items[${i}][quantity]`)) })
        const id = 'cs_live_' + randomUUID().replaceAll('-', '')
        const s = book.sessions[id] = { id, key, status: 'open', paid: false, reference: form.get('client_reference_id'), lines, amount: lines.reduce((n, l) => n + l.unit * l.quantity, 0),
          metadata: { pencil_response: form.get('metadata[pencil_response]'), pencil_attempt: form.get('metadata[pencil_attempt]') }, success: form.get('success_url'), cancel: form.get('cancel_url'),
          url: 'https://checkout.stripe.com/c/pay/' + id, created: seconds(), expires: seconds() + 86400 }
        log('card', 'checkout opened', { id, amount: s.amount, lines })
        return Response.json(view(s))
      }
      const one = pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/)
      if (one) {
        const s = book.sessions[one[1]]
        if (!s) return refuse(404, 'No such checkout session', 'resource_missing')
        if (one[2]) {
          if (s.status !== 'open') return refuse(400, 'Only open sessions can be expired')
          s.status = 'expired'; s.endedBy = 'pencil'; log('card', 'checkout ended by Pencil', { id: s.id })
          await announce('checkout.session.expired', view(s))
        }
        return Response.json(view(s))
      }
      if (request.method === 'POST' && pathname === '/v1/refunds') {
        const prior = book.refunds.find(r => r.key === key); if (prior) return Response.json(prior)
        const s = Object.values(book.sessions).find(s => s.intent === form.get('payment_intent')), amount = Number(form.get('amount'))
        if (!s) return refuse(404, 'No such payment_intent', 'resource_missing')
        if (refundsOf(s.intent).reduce((n, r) => n + r.amount, 0) + amount > s.amount) return refuse(400, 'Refund amount is greater than unrefunded amount on charge', 'charge_already_refunded')
        const r = { id: 're_' + randomUUID().replaceAll('-', ''), object: 'refund', key, charge: s.charge, payment_intent: s.intent, amount, currency: 'usd', status: 'succeeded', created: seconds(), metadata: { pencil_refund_attempt: form.get('metadata[pencil_refund_attempt]') } }
        book.refunds.push(r); log('card', 'refund', { session: s.id, amount })
        setTimeout(async () => { await announce('refund.created', r, key); await announce('charge.refunded', charge(s), key) }, 1500)
        return Response.json(r)
      }
      if (pathname === '/v1/refunds') return Response.json({ data: searchParams.has('payment_intent') ? refundsOf(searchParams.get('payment_intent')) : book.refunds.filter(r => r.created >= Number(searchParams.get('created[gte]') ?? 0) && r.created < Number(searchParams.get('created[lt]') ?? 1e12)).sort((a, b) => b.created - a.created), has_more: false })
      if (pathname === '/v1/charges') return Response.json({ data: Object.values(book.sessions).filter(s => s.paid && s.paidAt >= Number(searchParams.get('created[gte]') ?? 0) && s.paidAt < Number(searchParams.get('created[lt]') ?? 1e12)).map(charge).sort((a, b) => b.created - a.created), has_more: false })
      if (pathname.startsWith('/v1/charges/')) { const s = Object.values(book.sessions).find(s => s.charge === pathname.slice(12)); return s ? Response.json(charge(s)) : refuse(404, 'No such charge') }
      if (pathname === '/v1/checkout/sessions') return Response.json({ data: [], has_more: false })
      return refuse(404, 'Unrecognized request URL')
    },
    /** A buyer presses Pay. Returns where the card page sends them. */
    async pay(id, email, declined) {
      const s = book.sessions[id]
      if (!s || s.status !== 'open') return { problem: 'This checkout session has expired or was already paid.' }
      s.email = email
      if (declined) {
        await announce('payment_intent.payment_failed', { id: 'pi_try_' + randomUUID().slice(0, 8), object: 'payment_intent', metadata: s.metadata, livemode: true })
        return { problem: 'Your card was declined.' }
      }
      Object.assign(s, { status: 'complete', paid: true, paidAt: seconds(), intent: 'pi_' + randomUUID().replaceAll('-', ''), charge: 'ch_' + randomUUID().replaceAll('-', '') })
      log('card', 'paid', { id, amount: s.amount, email })
      await announce('checkout.session.completed', view(s)); await announce('charge.succeeded', charge(s))
      return { to: s.success }
    },
    async tick() {
      for (const s of Object.values(book.sessions)) if (s.status === 'open' && s.expires <= seconds()) { s.status = 'expired'; s.endedBy = 'time'; await announce('checkout.session.expired', view(s)) }
      for (const event of book.events) if (!event.delivered && (event.tries = (event.tries ?? 0) + 1) < 6) await send(event)
    },
    page(id, problem) {
      const s = book.sessions[id], money = n => '$' + (n / 100).toFixed(2)
      if (!s || s.status !== 'open') return `<!doctype html><meta name=viewport content="width=device-width"><title>Checkout</title><h1>This checkout session is no longer open</h1><p>You have not been charged on this page.</p>`
      return `<!doctype html><meta name=viewport content="width=device-width"><title>Pay Maple Grove Parents' Association</title><h1>Pay Maple Grove Parents' Association</h1>${problem ? `<p role=alert>${problem}</p>` : ''}
<ul>${s.lines.map(l => `<li>${l.name.replaceAll('<', '&lt;')} × ${l.quantity}: ${money(l.unit * l.quantity)}</li>`).join('')}</ul><p>Total due today: <b>${money(s.amount)}</b></p>
<form method=post><p><label>Email <input name=email type=email required></label></p><p><label>Card number <input name=card value="4242 4242 4242 4242"></label></p><button>Pay ${money(s.amount)}</button></form><p><a href="${s.cancel.replaceAll('"', '&quot;')}">Back to the form</a></p>`
    },
  }
}
