import { createHmac, randomUUID } from 'node:crypto'

/** A published order form: the buyer's address, then one or two seats at $48. `limits` can set its number of places. */
export async function orderForm(api, limits = {}) {
  const webhookSecret = 'whsec_' + randomUUID(), slug = 'order-' + randomUUID()
  await api('/api/app/connections/payment', { secretKey: 'rk_test_' + randomUUID().replaceAll('-', ''), webhookSecret }, 'PUT')
  const { id: flowId } = await api('/api/app/flows', { title: 'Seats for six months', slug })
  const path = '/api/app/flows/' + flowId, draft = () => api(path + '/draft')
  const add = async step => api(path + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
  await add({ kind: 'question', questionType: 'email', prompt: 'Where should we send your receipt?', required: true })
  await add({ kind: 'question', questionType: 'number', prompt: 'How many seats?', required: true,
    questionSettings: { min: 1, max: 2, decimalPlaces: 0 } })
  const { steps } = await draft()
  await add({ kind: 'payment', questionType: null, prompt: 'Review your order', questionSettings: { payment: {
    products: [{ id: 'seat', name: 'Seat', unitAmount: 4800, quantityStepId: steps[1].id }], options: [], minimum: 4800, maximum: 9600 } } })
  await add({ kind: 'completion', questionType: null, prompt: 'Thank you' })
  await api(path + '/notifications', { mode: 'off' }, 'PUT')
  await api(path + '/publish', { expectedVersion: (await draft()).flow.draftVersion, ...limits })
  return { flowId, path, base: '/api/public/flows/' + slug, webhookSecret, steps }
}

/** Take each order to Stripe Checkout, then confirm the paid ones with a signed event. */
export async function placeOrders(api, request, form, buyers) {
  const sessions = await Promise.all(buyers.map(() => api(form.base + '/sessions', { source: 'direct', deviceClass: 'desktop' })))
  await new Promise(resolve => setTimeout(resolve, 5100))
  const orders = []
  for (const [i, { email, seats, paid = true, honeypot }] of buyers.entries()) {
    const { sessionId, sessionToken, loadTime } = sessions[i]
    const { responseId, supportCode, payment } = await api(form.base + '/responses', { sessionId, sessionToken, loadTime, honeypot, idempotencyKey: randomUUID(),
      answers: [{ stepId: form.steps[0].id, value: email }, { stepId: form.steps[1].id, value: seats }] })
    orders.push({ order: responseId, supportCode, session: payment.checkoutSessionId, amount: seats * 4800 })
    if (!paid) continue
    await payOrder(request, form, { order: responseId, session: payment.checkoutSessionId, amount: seats * 4800 })
  }
  return orders
}

/** Confirm one order with a signed event. */
export async function payOrder(request, form, { order, session, amount }) {
  const created = Math.floor(Date.now() / 1000)
  const body = JSON.stringify({ id: 'evt_' + randomUUID(), type: 'checkout.session.completed', created, livemode: false, data: { object: {
    id: session, client_reference_id: order, metadata: { pencil_response: order, pencil_attempt: '1' },
    payment_status: 'paid', currency: 'usd', payment_intent: 'pi_' + order, amount_subtotal: amount, amount_total: amount } } })
  const signature = createHmac('sha256', form.webhookSecret).update(created + '.' + body).digest('hex')
  const response = await request('/api/public/payments/stripe', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + created + ',v1=' + signature } })
  if ((await response.json()).outcome !== 'applied') throw new Error('The signed payment event was not applied.')
}
