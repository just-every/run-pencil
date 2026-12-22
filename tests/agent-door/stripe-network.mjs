// A test-only stand-in for the few Stripe calls an order and its refund make.
// It keeps Stripe's own rules: one refund per idempotency key, never above capture.
const sessions = new Map(), refunds = []
const refused = message => Response.json({ error: { type: 'invalid_request_error', message } }, { status: 400 })
const total = form => {
  let sum = 0
  for (let i = 0; form.has(`line_items[${i}][quantity]`); i++) {
    sum += Number(form.get(`line_items[${i}][price_data][unit_amount]`)) * Number(form.get(`line_items[${i}][quantity]`))
  }
  return sum
}

export default { async fetch(request) {
  const { origin, pathname, searchParams } = new URL(request.url)
  if (origin !== 'https://api.stripe.com') return refused('Unexpected origin')
  const livemode = request.headers.get('Authorization')?.includes('_live_') ?? false
  const form = new URLSearchParams(request.method === 'POST' ? await request.text() : '')
  if (request.method === 'POST' && pathname === '/v1/checkout/sessions') {
    const reference = form.get('client_reference_id'), id = 'cs_test_' + reference + '_' + form.get('metadata[pencil_attempt]')
    sessions.set('pi_' + reference, total(form))
    return Response.json({ id, status: 'open', payment_status: 'unpaid', livemode, amount_total: total(form),
      url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: Math.floor(Date.now() / 1000) + 3600 })
  }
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
  if (request.method === 'GET' && pathname.startsWith('/v1/charges/ch_')) {
    const id = pathname.slice('/v1/charges/'.length), intent = id.slice(3)
    return Response.json({ id, payment_intent: intent, amount_refunded: rows(intent).reduce((sum, refund) => sum + refund.amount, 0) })
  }
  return refused('Unexpected provider operation')
} }
