import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'
import { orderForm, placeOrders } from './agent-door/order-fixture.mjs'
import stripe from './agent-door/stripe-network.mjs'

const tool = 'pencil.flows.sign_ups', scope = 'pencil.signups.read'
type Item = { responseId: string; revisionId: string; optedOut: boolean; payment: object | null; answers: { type: string; value: unknown; labels: string[]; withheld: string | null }[] }

contract(['LEDG-001', 'PAY-001'], 'one read gives an agent each person who signed up, whether they paid and who asked for no more email', async () => {
  const worker = await signedWorker(stripe.fetch)
  try {
    const { api, door } = worker
    const db = await worker.runtime.getD1Database('DB')
    const call = async (name: string, args: object, grant = scope, options = {}) => door.tool(name, args, { token: await accessToken(door, { scope: grant }), ...options })
    const read = async (args: object): Promise<{ items: Item[]; held: number; heldPaid?: number; heldPaidOrders?: object[]; next: string | null; readAt: string }> => {
      const answer = await call(tool, args)
      expect(errorCode(answer)).toBeNull()
      return answer.result.structuredContent
    }
    const value = (item: Item, type: string) => item.answers.find(row => row.type === type)
    const shop = await orderForm(api), slug = 'open-day-' + randomUUID()
    const { id: openDay } = await api('/api/app/flows', { title: 'Open day', slug })
    const draft = () => api(`/api/app/flows/${openDay}/draft`)
    for (const step of [
      { kind: 'question', questionType: 'full_name', prompt: 'Your name', required: true },
      { kind: 'question', questionType: 'email', prompt: 'Your email', required: true },
      { kind: 'question', questionType: 'single_choice', prompt: 'Which day?', required: true, choices: [{ label: '4 March', value: 'a' }, { label: '10 March', value: 'b' }, { label: 'Another day', value: 'other' }] },
      { kind: 'question', questionType: 'consent', prompt: 'News', required: false, questionSettings: { statement: 'Email me about later courses.' } },
      { kind: 'question', questionType: 'consent', prompt: 'May we write?', required: false, questionSettings: { purpose: 'feedback_follow_up', statement: 'Please email me about this.' } },
      { kind: 'question', questionType: 'email', prompt: 'Who comes along?', required: false },
      { kind: 'completion', questionType: null, prompt: 'Thank you' },
    ]) await api(`/api/app/flows/${openDay}/draft/steps`, { step, expectedVersion: (await draft()).flow.draftVersion })
    const { steps, choices, flow } = await draft()
    await api(`/api/app/flows/${openDay}/draft`, { expectedVersion: flow.draftVersion, stepId: steps[2].id, prompt: 'Which day?', required: true, questionSettings: { otherChoiceId: choices[2].id } }, 'PUT')
    await api(`/api/app/flows/${openDay}/publish`, { expectedVersion: (await draft()).flow.draftVersion })
    const base = '/api/public/flows/' + slug
    const submit = async (given: string, address: string, may: boolean, wait = 5100) => {
      const session = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop' })
      await new Promise(resolve => setTimeout(resolve, wait))
      const answers = [{ given, family: 'Reed' }, address, may ? choices[1].id : { choiceIds: [choices[2].id], otherText: '4 March' }, true, may, ...(wait ? [] : ['guest-of-ed@guest.example'])]
      return (await api(base + '/responses', { ...session, idempotencyKey: randomUUID(), answers: answers.map((answer, i) => ({ stepId: steps[i].id, value: answer })) })).responseId as string
    }
    const [[paid, unpaid, waiting], mia, jo, quick] = await Promise.all([
      placeOrders(api, door.request, shop, [{ email: 'Priya@Buyer.example', seats: 2 }, { email: 'aria@buyer.example', seats: 1, paid: false },
        { email: 'lee@buyer.example', seats: 1, honeypot: 'filled in by a browser' }]),
      submit('Mia', 'mia@guest.example', true), submit('Jo', 'jo@guest.example', false), submit('Ed', 'ed@guest.example', true, 0),
    ])

    // Money is what the owner's ledger holds. An unfinished checkout is unknown, never zero.
    const orders = await read({ flowId: shop.flowId })
    const of = (id: string) => orders.items.find(item => item.responseId === id)!
    expect(orders.items).toHaveLength(2)
    // Lee paid, but the sign-up waits for a person: the agent and the review both say that money came in.
    expect(orders).toMatchObject({ held: 1, heldPaid: 1, reviewUrl: expect.stringContaining(`/app/flows/${shop.flowId}/results`), timeZone: (await api('/api/app/workspace')).timeZone })
    expect(await api(`/api/app/revisions/${orders.items[0].revisionId}/quarantine`)).toMatchObject([{ id: waiting.order, quarantineReason: 'honeypot', paidAmount: 4800 }])
    // When, how much and why: enough for the owner to find it. Who it is stays on the owner's page.
    expect(orders.heldPaidOrders).toEqual([{ submittedAt: expect.any(String), paidAt: expect.any(String), paidCents: 4800, environment: 'test', reason: 'honeypot' }])
    expect(JSON.stringify(orders)).not.toContain('lee@buyer.example')
    expect(value(of(paid.order), 'email')).toMatchObject({ value: 'Priya@Buyer.example', withheld: null })
    expect(of(paid.order).payment).toMatchObject({ state: 'paid', evidence: 'recorded', capturedCents: 9600, refundedCents: 0 })
    expect(of(unpaid.order).payment).toMatchObject({ state: 'pending', evidence: 'unresolved', capturedCents: null, refundedCents: null, paidAt: null })

    // Everybody's own answers together. A follow-up question left at no keeps the address with the team.
    const first = await read({ flowId: openDay, limit: 1 }), second = await read({ flowId: openDay, limit: 1, after: first.next })
    expect([first.held, first.items.length, second.items.length, second.next]).toEqual([1, 1, 1, null])
    const people = [...first.items, ...second.items], person = (id: string) => people.find(item => item.responseId === id)!
    expect(value(person(mia), 'full_name')!.value).toBe('Mia Reed')
    expect(value(person(mia), 'email')).toMatchObject({ value: 'mia@guest.example', withheld: null })
    expect(value(person(mia), 'single_choice')!.labels).toEqual(['10 March'])
    // What Jo wrote reads like a day the company offers. It stays Jo's own words.
    expect(value(person(jo), 'single_choice')).toMatchObject({ labels: ['Another day'], otherText: '4 March' })
    expect(value(person(mia), 'consent')).toMatchObject({ value: true, labels: ['Email me about later courses.'] })
    expect(person(mia).payment).toBeNull()
    expect(value(person(jo), 'email')).toMatchObject({ value: null, withheld: 'not-granted' })
    expect(JSON.stringify(people)).not.toMatch(/ed@guest|jo@guest/)

    // Later only what changed: a released sign-up, a stop and a refund.
    await api(`/api/app/responses/${quick}/release`, {})
    const stopped = await call('pencil.flows.stop_email', { responseId: mia, idempotency_key: randomUUID() }, 'pencil.audience.write')
    expect(stopped.result?.structuredContent, errorCode(stopped)).toEqual({ _notice: expect.any(String), responseId: mia, stopped: true }) // nobody had a contact for Mia
    const later = await read({ flowId: openDay, changedSince: second.readAt })
    expect([later.held, ...later.items.map(item => [item.responseId, item.optedOut, value(item, 'email')!.withheld])].sort())
      .toEqual([0, [mia, true, 'opted-out'], [quick, false, null]].sort())
    expect(JSON.stringify(later)).not.toContain('mia@guest')
    // Ed gave two addresses. The refusal says how to go on: name the one that is his.
    const stop = (who: object) => call('pencil.flows.stop_email', { ...who, idempotency_key: randomUUID() }, 'pencil.audience.write')
    const unclear = await stop({ responseId: quick })
    expect(errorCode(unclear)).toBe('ambiguous_address')
    expect(JSON.stringify(unclear)).toContain('Call again with the exact email')
    expect((await stop({ email: 'ed@guest.example' })).result?.structuredContent).toEqual({ _notice: expect.any(String), stopped: true })
    await api(`/api/app/payments/${paid.order}/refund`, { amount: 4800, confirm: true })
    expect((await read({ flowId: shop.flowId, changedSince: orders.readAt })).items).toMatchObject([{ responseId: paid.order, payment: { state: 'partially_refunded', capturedCents: 9600, refundedCents: 4800 } }])

    // No earlier grant lists people, a survey without addresses is refused, and a held read keeps nothing.
    expect((await call(tool, { flowId: openDay }, 'pencil.flows.read pencil.responses.read pencil.addresses.read pencil.orders.find')).status).toBe(403)
    const { id: survey } = await api('/api/app/flows', { title: 'Survey', slug: 'survey-' + randomUUID() })
    expect(errorCode(await call(tool, { flowId: survey }))).toBe('NOT_FOUND')
    await door.adopt(heldPolicy())
    const held = await call(tool, { flowId: shop.flowId })
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const replay = await call(tool, { flowId: shop.flowId }, scope, { requestState: held.result.requestState })
    expect(replay.result.structuredContent.items).toHaveLength(2)
    expect((await db.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE saved LIKE '%buyer.example%' OR result LIKE '%buyer.example%'").first()).n).toBe(0)
    await door.adopt(autonomousPolicy())
    // Two orders were sent in and one of them never paid: the forms list and the results say so beside the count. Lee’s waits for a person.
    expect((await api('/api/app/dashboard')).find((flow: { id: string }) => flow.id === shop.flowId)).toMatchObject({ completedResponses: 2, unpaidResponses: 1, heldResponses: 1 })
    expect(await api(`/api/app/flows/${shop.flowId}/results`)).toMatchObject({ completedResponses: 2, unpaidResponses: 1 })
    // Published again, the form’s results still say that Lee waits for review on the first publication.
    const path = `/api/app/flows/${shop.flowId}`
    await api(path + '/publish', { expectedVersion: (await api(path + '/draft')).flow.draftVersion })
    expect(await api(path + '/results')).toMatchObject({ heldResponses: 1, heldOnOtherRevisions: [{ revisionId: orders.items[0].revisionId, number: 1, held: 1 }] })
    // The first page still says how many of the earlier orders never paid.
    expect((await api('/api/app/dashboard')).find((flow: { id: string }) => flow.id === shop.flowId)).toMatchObject({ completedResponses: 0, unpaidResponses: 0, totalCompletedResponses: 2, totalUnpaidResponses: 1 })
  } finally { await worker.runtime.dispose() }
}, 60_000)
