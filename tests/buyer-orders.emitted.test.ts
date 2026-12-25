import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'
import { orderForm, placeOrders } from './agent-door/order-fixture.mjs'
import stripe from './agent-door/stripe-network.mjs'

const find = 'pencil.flows.buyer_orders', refund = 'pencil.flows.refund_order'

contract(['PAY-001', 'PAY-005'], 'an authorized agent finds the orders behind a customer email and refunds one with the owner’s approval', async () => {
  const sent: string[] = []
  let loseReply = false
  const worker = await signedWorker(async request => {
    if (request.method === 'POST' && request.url.endsWith('/v1/refunds')) sent.push(request.headers.get('Idempotency-Key')!)
    const response = await stripe.fetch(request)
    if (!loseReply || !request.url.endsWith('/v1/refunds') || request.method !== 'POST') return response
    loseReply = false
    return new Response(null, { status: 502 })
  })
  try {
    const { api, door } = worker
    const db = await worker.runtime.getD1Database('DB')
    const form = await orderForm(api)
    const [first, second, seats, unpaid] = await placeOrders(api, door.request, form, [
      { email: 'priya@buyer.example', seats: 1 }, { email: 'Priya@Buyer.example', seats: 1 },
      { email: 'lena@buyer.example', seats: 2 }, { email: 'aria@buyer.example', seats: 1, paid: false },
    ])
    const call = async (tool: string, args: object, scope: string, options = {}) => door.tool(tool, args, { token: await accessToken(door, { scope }), ...options })
    const search = async (args: object) => {
      const answer = await call(find, args, 'pencil.orders.find')
      expect(errorCode(answer)).toBeNull()
      return answer.result.structuredContent
    }
    type Request = { order: string; revision: string; amountCents: number; key?: string }
    const request = ({ order, revision, amountCents, key = randomUUID() }: Request) => call(refund,
      { order, amountCents, reason: 'Bought twice, ticket 1009.', expected_revision: revision, idempotency_key: key }, 'pencil.refunds.write')
    const fields = (answer: { result: { _meta: Record<string, { fields?: object }> } }) => answer.result._meta['com.runeditrun/error']

    // Both of Priya's orders, whatever case the address was typed in, and nobody else's.
    const found = await search({ email: ' PRIYA@buyer.example ' })
    expect(found.more).toBe(false)
    expect(found.orders.map((item: { order: string }) => item.order).sort()).toEqual([first.order, second.order].sort())
    expect(found.orders[0]).toMatchObject({ form: 'Seats for six months', matchedQuestions: ['Where should we send your receipt?'],
      items: [{ name: 'Seat', quantity: 1, unitCents: 4800 }], evidence: 'recorded', state: 'paid', environment: 'test',
      capturedCents: 4800, refundedCents: 0, refundableCents: 4800, paidAt: expect.any(String), lastRefundAt: null })
    expect(JSON.stringify(found)).not.toMatch(/@|cs_test|pi_|PC-/i)
    expect((await search({ supportCode: seats.supportCode })).orders).toMatchObject([{ order: seats.order, capturedCents: 9600 }])
    expect((await search({ email: 'aria@buyer.example' })).orders).toMatchObject([{ order: unpaid.order, evidence: 'unresolved', refundableCents: 0, paidAt: null }])
    for (const email of ['buyer.example@nobody.example', 'riya@buyer.example']) expect((await search({ email })).orders).toEqual([])
    for (const args of [{}, { email: 'priya' }, { email: 'priya@buyer.example', supportCode: seats.supportCode }]) {
      expect(errorCode(await call(find, args, 'pencil.orders.find'))).toBe('invalid_arguments')
    }
    // Existing payment grants gain neither ability.
    const older = 'pencil.payments.read pencil.orders.read pencil.movements.read pencil.flows.write'
    expect((await call(find, { email: 'priya@buyer.example' }, older)).status).toBe(403)
    expect((await call(refund, { order: first.order, amountCents: 4800, reason: 'x', idempotency_key: randomUUID() }, older + ' pencil.orders.find')).status).toBe(403)

    // The owner sees who, what and why. Nothing reaches Stripe before the decision.
    await door.adopt(heldPolicy())
    const duplicate = { order: second.order, revision: found.orders[0].revision, amountCents: 4800, key: randomUUID() }
    const held = await request(duplicate), again = await request({ ...duplicate, key: randomUUID() })
    expect(sent).toEqual([])
    const { approval } = await (await door.personRequest('/agents/api/approvals/' + held.result._meta['com.runeditrun/approval'].id)).json()
    expect(approval.summary).toMatchObject({ target: { name: 'Seats for six months', email: 'priya@buyer.example' }, amount: { value: 48, currency: 'USD' } })
    expect(approval.summary.items.join(' ')).toContain('Full refund of a $48.00 payment')
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const receipt = await request(duplicate)
    expect(receipt.result.structuredContent).toMatchObject({ order: second.order, requestedCents: 4800, status: 'succeeded', refundedCents: 4800, refundableCents: 0 })
    // A second approval for the same money is void, and a repeated key sends nothing.
    expect((await door.decideApproval(again)).body.approval.state).toBe('refused')
    expect(sent).toHaveLength(1)

    await door.adopt(autonomousPolicy())
    const lena = (await search({ email: 'lena@buyer.example' })).orders[0]
    // A part of a payment is named to the cent, beside the whole.
    await door.adopt(heldPolicy())
    const part = await request({ order: lena.order, revision: lena.revision, amountCents: 2050 })
    const asked = await (await door.personRequest('/agents/api/approvals/' + part.result._meta['com.runeditrun/approval'].id)).json()
    expect(asked.approval.summary.items.join(' ')).toContain('Refunds $20.50 of a $96.00 payment')
    const page = await (await door.personRequest('/agents/approvals/' + part.result._meta['com.runeditrun/approval'].id)).text()
    expect(page).toMatch(/Amount: USD\s20\.50/)
    expect(page).not.toContain('unit unknown')
    expect(page).toContain('The amount is $20.50. Your company’s limits count whole dollars, so there it counts as $21.00.')
    await door.adopt(autonomousPolicy())
    const over = await request({ order: lena.order, revision: lena.revision, amountCents: 9601 })
    expect(fields(over)).toMatchObject({ code: 'refund_exceeds_order', refundableCents: 9600 })
    expect(errorCode(await request({ order: unpaid.order, revision: (await search({ email: 'aria@buyer.example' })).orders[0].revision, amountCents: 100 }))).toBe('order_unresolved')
    expect(errorCode(await request({ order: second.order, revision: duplicate.revision, amountCents: 4800 }))).toBe('revision_conflict')
    expect(sent).toHaveLength(1)

    // Stripe makes the refund but its answer is lost. The amount stays reserved
    // and the agent can only ask for the same refund, which is never made twice.
    loseReply = true
    expect(fields(await request({ order: lena.order, revision: lena.revision, amountCents: 4800 })).message).toContain('Stripe did not confirm')
    const waiting = (await search({ email: 'lena@buyer.example' })).orders[0]
    expect(waiting).toMatchObject({ pendingRefundCents: 4800, refundedCents: 0, refundableCents: 0 })
    expect(errorCode(await request({ order: lena.order, revision: waiting.revision, amountCents: 9600 }))).toBe('refund_pending')
    expect((await request({ order: lena.order, revision: waiting.revision, amountCents: 4800 })).result.structuredContent)
      .toMatchObject({ status: 'succeeded', refundedCents: 4800, refundableCents: 4800 })
    expect(sent).toHaveLength(2)
    const native = (await api('/api/app/payments')).payments
    expect(native.find((row: { responseId: string }) => row.responseId === lena.order)).toMatchObject({ state: 'partially_refunded', refundedAmount: 4800 })

    // Erasing the buyer also clears the address and reason a decision kept.
    await door.adopt(heldPolicy())
    await call(find, { email: 'priya@buyer.example' }, 'pencil.orders.find')
    const kept = async () => (await db.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE saved LIKE '%priya@buyer%' OR saved LIKE '%ticket 1009%' AND saved LIKE '%'||?||'%'").bind(second.order).first()).n
    expect(await kept()).toBeGreaterThan(1)
    await api('/api/app/privacy/erase', { identifier: 'priya@buyer.example', confirm: true })
    expect(await kept()).toBe(0)

    // Whoever approves a form that takes money reads the price it had until now, and that an unpaid order sends them no email.
    const { flow: { draftVersion }, steps } = await api(form.path + '/draft'), order = steps.find((step: { kind: string }) => step.kind === 'payment')
    await door.adopt(autonomousPolicy())
    await call('pencil.flows.update_step', { flowId: form.flowId, stepId: order.id, expectedVersion: draftVersion, expected_revision: draftVersion, prompt: order.prompt, required: false,
      questionSettings: { payment: { ...order.questionSettings.payment, products: [{ ...order.questionSettings.payment.products[0], unitAmount: 5200 }], minimum: 5200, maximum: 10400 } }, idempotency_key: randomUUID() }, 'pencil.flows.write')
    await door.adopt(heldPolicy())
    const { flow } = await api(form.path + '/draft')
    const publish = await call('pencil.flows.publish', { flowId: form.flowId, expectedVersion: flow.draftVersion, expected_revision: flow.draftVersion, answerMail: 'immediately', idempotency_key: randomUUID() }, 'pencil.flows.write')
    expect((await (await door.personRequest('/agents/api/approvals/' + publish.result._meta['com.runeditrun/approval'].id)).json()).approval.summary.items)
      .toEqual(expect.arrayContaining(['Takes payment through Stripe: $52.00 to $104.00. Buyers are refused while Stripe is not connected in Settings, Payments.',
        'The open form charges $48.00 to $96.00. People who have already paid keep that price.', 'Unpaid orders send no email. Find them on the Payments page.']))
    expect((await door.decideApproval(publish)).body.approval.state).toBe('executed')
  } finally { await worker.runtime.dispose() }
}, 60_000)
