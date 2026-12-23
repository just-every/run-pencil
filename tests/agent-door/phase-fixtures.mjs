import { followUpFixture } from './follow-up-fixture.mjs'
import { randomUUID } from 'node:crypto'
import { exported, forms } from './typeform-company.mjs'
import { orderForm, placeOrders } from './order-fixture.mjs'

// Provision a fresh known recipient through the ordinary signed-in route.
export default async function phaseFixtures(context) {
  const { request, origin, cookie, phase } = context
  const response = await request(new URL('/api/app/distribution/contacts', origin).href, {
    method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Survey recipient', email: `${randomUUID()}@example.invalid` }),
  })
  if (!response.ok) throw new Error('Could not prepare a survey recipient.')
  const { id: contactId } = await response.json()
  const used = phase === 'autonomous' || phase === 'held' || phase.startsWith('blocked:')
  const [replies, order] = used ? await Promise.all([followUpFixture(context), paidOrder(context)]) : [{}]
  return { values: { ...replies, ...(order && { order }), contactId, movingIn: movingIn(), slug: `door-${randomUUID()}`, copySlug: `door-copy-${randomUUID()}` } }
}

/** A course certificate form with its first two answers, as another product exports them. Each phase brings its own form. */
function movingIn() {
  const source = forms.find(form => form.key === 'certificate')
  return { definition: JSON.stringify({ ...source.definition, title: `Certificate ${randomUUID()}` }), csv: exported(source).csv.split('\r\n').slice(0, 3).join('\r\n') }
}

/** One paid order to find by its buyer's address and refund, on the test network edge. */
async function paidOrder({ request, origin, cookie }) {
  const send = (path, init) => request(new URL(path, origin).href, init)
  const api = async (path, data, method = data === undefined ? 'GET' : 'POST') => {
    const response = await send(path, { method, body: JSON.stringify(data),
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(path.startsWith('/api/app/') ? { Cookie: cookie } : {}) } })
    if (!response.ok) throw new Error('Order fixture failed at the native door.')
    return response.status === 204 ? undefined : response.json()
  }
  const email = `${randomUUID()}@example.invalid`
  const form = await orderForm(api), [{ order }] = await placeOrders(api, send, form, [{ email, seats: 1 }])
  // The buyer is also a known contact, so their request to stop mail has one to record.
  await api('/api/app/distribution/contacts', { name: `Buyer ${order}`, email })
  return { flowId: form.flowId, order, email }
}
