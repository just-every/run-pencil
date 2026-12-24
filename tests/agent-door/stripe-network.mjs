// A test-only stand-in for the few Stripe calls an order and its refund make.
// It keeps Stripe's own rules: one refund per idempotency key, never above capture.
const sessions = new Map(), pages = new Map(), refunds = []
const refused = message => Response.json({ error: { type: 'invalid_request_error', message } }, { status: 400 })
const total = form => {
  let sum = 0
  for (let i = 0; form.has(`line_items[${i}][quantity]`); i++) {
    sum += Number(form.get(`line_items[${i}][price_data][unit_amount]`)) * Number(form.get(`line_items[${i}][quantity]`))
  }
  return sum
}

export default { async fetch(request, { fixture } = {}) {
  const { origin, pathname, searchParams } = new URL(request.url)
  if (origin !== 'https://api.stripe.com') return refused('Unexpected origin')
  const livemode = request.headers.get('Authorization')?.includes('_live_') ?? false
  const form = new URLSearchParams(request.method === 'POST' ? await request.text() : '')
  if (request.method === 'POST' && pathname === '/v1/checkout/sessions') {
    const reference = form.get('client_reference_id'), id = 'cs_test_' + reference + '_' + form.get('metadata[pencil_attempt]')
    const page = { id, status: 'open', payment_status: 'unpaid', livemode, amount_subtotal: total(form), amount_total: total(form), currency: 'usd', client_reference_id: reference, payment_intent: null, subscription: null, invoice: null,
      metadata: { pencil_response: form.get('metadata[pencil_response]'), pencil_attempt: form.get('metadata[pencil_attempt]') },
      url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: Number(form.get('expires_at') ?? Math.floor(Date.now() / 1000) + 3600) }
    sessions.set('pi_' + reference, total(form))
    pages.set(id, page)
    return Response.json(page)
  }
  // A buyer pays on Stripe's own page, so the phase fixture names the paid pages. A paid page cannot be ended any more.
  const intentOf = page => 'pi_' + page.client_reference_id, paid = (fixture?.paid ?? []).map(id => pages.get(id)).filter(Boolean)
  const known = paid.find(page => pathname.startsWith('/v1/checkout/sessions/' + page.id))
  if (known) return pathname.endsWith('/expire') ? refused('Only an open page can be ended')
    : Response.json({ ...known, status: 'complete', payment_status: 'paid', payment_intent: intentOf(known), url: null })
  if (request.method === 'POST' && pathname === '/v1/refunds') {
    const key = request.headers.get('Idempotency-Key'), prior = refunds.find(refund => refund.key === key)
    if (prior) return Response.json(prior.refund)
    const intent = form.get('payment_intent'), amount = Number(form.get('amount'))
    const returned = refunds.filter(({ refund }) => refund.payment_intent === intent).reduce((sum, { refund }) => sum + refund.amount, 0)
    if (!sessions.has(intent) || returned + amount > sessions.get(intent)) return refused('Refund exceeds capture')
    const refund = { id: 're_' + (refunds.length + 1), charge: 'ch_' + intent, payment_intent: intent, amount, currency: 'usd', status: 'succeeded',
      created: Math.floor(Date.now() / 1000), metadata: { pencil_refund_attempt: form.get('metadata[pencil_refund_attempt]') } }
    refunds.push({ key, refund })
    return Response.json(refund)
  }
  const rows = intent => refunds.map(({ refund }) => refund).filter(refund => refund.payment_intent === intent)
  if (request.method === 'GET' && pathname === '/v1/refunds') return Response.json({ data: rows(searchParams.get('payment_intent')), has_more: false })
  const charged = request.method === 'GET' && pathname === '/v1/charges' && paid.find(page => intentOf(page) === searchParams.get('payment_intent'))
  if (charged) {
    const intent = intentOf(charged), amount = charged.amount_total
    return Response.json({ has_more: false, data: [{ id: 'ch_' + intent, payment_intent: intent, created: Math.floor(Date.now() / 1000), livemode: charged.livemode, currency: 'usd', status: 'succeeded', paid: true, captured: true, disputed: false,
      amount, amount_captured: amount, amount_refunded: rows(intent).reduce((sum, refund) => sum + refund.amount, 0), payment_method_details: { type: 'card', card: { last4: '4242' } } }] })
  }
  if (request.method === 'GET' && pathname.startsWith('/v1/charges/ch_')) {
    const id = pathname.slice('/v1/charges/'.length), intent = id.slice(3)
    return Response.json({ id, payment_intent: intent, amount_refunded: rows(intent).reduce((sum, refund) => sum + refund.amount, 0) })
  }
  return refused('Unexpected provider operation')
} }
