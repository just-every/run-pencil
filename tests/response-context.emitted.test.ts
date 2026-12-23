import { createHmac, randomUUID } from 'node:crypto'
import { JSDOM } from 'jsdom'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy, seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'
import { privacyLine } from './helpers/privacy-note'
import { workshop } from './helpers/checkout'

const forms = 'pencil.flows.read', sensitive = 'pencil.responses.read', payments = 'pencil.payments.read'
const context = 'response_context'
const ids = (page: { items: { responseId: string }[] }) => page.items.map(row => row.responseId)

contract(['RSLT-001', 'LEDG-001', 'RESP-005'], 'a same-count payment swap restarts associated answers while released text continues', async () => {
  let sessions = 0
  const unexpected: string[] = []
  const refunds: { id: string; amount: number; payment_intent: string; charge: string; currency: string; status: string }[] = []
  const worker = await signedWorker(async request => {
    const url = new URL(request.url)
    if (url.origin === 'https://api.stripe.com') {
      if (request.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
        const id = 'cs_survey_' + ++sessions
        return Response.json({ id, status: 'open', payment_status: 'unpaid', livemode: false,
          url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
      }
      if (request.method === 'GET' && url.pathname === '/v1/refunds' && url.searchParams.get('payment_intent') === 'pi_survey_1') {
        return Response.json({ data: refunds, has_more: false })
      }
      if (request.method === 'GET' && url.pathname === '/v1/charges/ch_survey') return Response.json({
        id: 'ch_survey', payment_intent: 'pi_survey_1', amount_refunded: refunds.reduce((n, r) => n + r.amount, 0),
      })
    }
    unexpected.push(url.hostname)
    throw new Error('Unexpected outbound request')
  })
  const { api, door } = worker
  try {
    const { base, path, start, webhookSecret } = await workshop(worker)
    await api(path + '/notifications', { mode: 'off' }, 'PUT')
    const { flow, steps } = await api(path + '/draft')
    const publication = { flowId: flow.id, revisionId: flow.currentPublishedRevisionId }
    const questionId = steps[0].id
    const selection = { ...publication, questionIds: [questionId], limit: 2 }
    const call = async (verb: string, args: object, scope: string, options = {}) =>
      door.tool('pencil.flows.' + verb, args, { token: await accessToken(door, { scope }), ...options })
    const read = async (verb: string, args: object, scope: string) => {
      const answer = await call(verb, args, scope)
      expect(errorCode(answer), verb).toBeNull()
      return answer.result.structuredContent
    }
    const results = (args = {}) => read('results', { ...publication, ...args }, forms)
    const page = (args = {}) => read(context, { ...selection, ...args }, sensitive)
    const outcomes = async () => (await read('payment_outcomes', publication, payments)).offers[0].outcomes
    const event = async (type: string, object: object) => {
      const created = seconds()
      const body = JSON.stringify({ type, id: 'evt_' + randomUUID(), created, livemode: false, data: { object } })
      const signature = createHmac('sha256', webhookSecret).update(created + '.' + body).digest('hex')
      const response = await door.request('/api/public/payments/stripe', { method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + created + ',v1=' + signature } })
      expect((await response.json()).outcome).toBe('applied')
    }
    const settle = (n: number) => event('checkout.session.completed', { id: 'cs_survey_' + n, payment_status: 'paid',
      payment_intent: 'pi_survey_' + n, amount_subtotal: 1900, amount_total: 1900 })
    const refund = async (amount: number) => {
      const row = { id: 're_' + amount, amount, payment_intent: 'pi_survey_1', charge: 'ch_survey', currency: 'usd', status: 'succeeded' }
      refunds.push(row)
      await event('refund.created', row)
    }
    const html = await (await door.request('/f/workshop')).text()
    const disclosure = new JSDOM(html).window.document.querySelector('aside details [data-disclosure="agent-access"]')
    expect(disclosure?.textContent?.trim()).toBeTruthy()
    expect(disclosure?.closest('details')?.querySelector('summary')).toBeTruthy()
    expect(privacyLine(html)).not.toContain('anonymous')
    expect(disclosure!.textContent).toContain('refund')
    const tools = (await door.mcp('tools/list')).result.tools
    for (const verb of ['results', context, 'payment_outcomes']) {
      const tool = tools.find(tool => tool.name === 'pencil.flows.' + verb)
      expect(tool.description.trim()).toBeTruthy()
      expect(tool.annotations.readOnlyHint).toBe(true)
    }
    expect((await call('results', publication, sensitive)).status).toBe(403)
    expect((await call(context, selection, payments)).status).toBe(403)

    const notes = ['Ask guest@example.test', 'Blue', 'Green', 'Red', 'Yellow']
    const inputs = []
    for (const note of notes) {
      const input = await start()
      input.answers[0].value = note
      inputs.push(input)
    }
    const later = await start()
    await new Promise(resolve => setTimeout(resolve, 5100))
    const responses: string[] = []
    for (const input of inputs) responses.push((await api(base + '/responses', input)).responseId)
    expect(responses).toEqual([...responses].sort())
    for (const n of [1, 2, 3, 4]) await settle(n)
    const mark = (value: string) => read('record_test_response', { ...publication, expected_revision: publication.revisionId,
      idempotency_key: randomUUID(), answers: [{ stepId: questionId, value }, { stepId: steps[1].id, value: true }] }, 'pencil.flows.write')
    await mark('Marked example')
    const report = await results()
    const question = report.questions.find(q => q.id === questionId)
    expect(question).toMatchObject({ answered: 6, testAnswered: 1, summary: {
      texts: ['Marked example', ...notes.slice(1).reverse()], testTextIndexes: [0], nextText: expect.any(String) } })
    const textPage = { questionId, textCursor: question.summary.nextText }
    expect((await call('payment_outcomes', publication, forms + ' ' + sensitive)).status).toBe(403)
    expect(await outcomes()).toMatchObject([{ state: 'paid', environment: 'test', count: 4 }, { state: 'pending', count: 1 }])
    const first = await page()
    expect(ids(first)).toEqual(responses.slice(0, 2))
    expect(first.items[0]).toMatchObject({ permission: null, workflow: null, answers: [{ value: notes[0] }] })
    expect(JSON.stringify(first.items)).not.toMatch(/payment|checkout|livemode|pi_survey|cs_survey/i)
    const more = { ...selection, after: first.next }
    const second = await page(more)
    expect(ids(second)).toEqual(responses.slice(2, 4))
    expect(second.next).toBeNull()
    expect((await call(context, more, forms)).status).toBe(403)
    for (const change of [{ consent: randomUUID() }, { act: { sub: door.agentId, name: 'Reader', specialist: 'other' } }]) {
      const token = await accessToken(door, { scope: sensitive, ...change })
      expect((await call(context, more, sensitive, { token })).result.isError).toBe(true)
    }
    const manager = () => accessToken(door, { scope: sensitive, client_id: 'rer-business', consent: randomUUID() })
    const managed = (await call(context, selection, sensitive, { token: await manager() })).result.structuredContent
    const continuation = { ...selection, after: managed.next }
    expect(ids((await call(context, continuation, sensitive, { token: await manager() })).result.structuredContent))
      .toEqual(ids(second))

    // Refund an already-read response, then settle a different pending one
    // beyond the cursor. The four eligible records never include all five.
    await refund(400)
    expect(ids(await page({ limit: 5 }))).toEqual(responses.slice(1, 4))
    const interim = await page()
    await settle(5)
    await worker.restart()
    expect(await outcomes()).toMatchObject([{ state: 'paid', count: 4 }, { state: 'partially_refunded', count: 1 }])
    const stale = await call(context, more, sensitive)
    // This selection only saw the change beyond its cursor.
    expect((await call(context, { ...selection, after: interim.next }, sensitive)).result.content).toEqual(stale.result.content)
    expect((await call(context, continuation, sensitive, { token: await manager() })).result.content).toEqual(stale.result.content)
    expect(stale.result.isError).toBe(true)
    expect(stale.result.structuredContent).toBeUndefined()
    const { notice, ...refusal } = JSON.parse(stale.result.content[0].text)
    expect(notice).toMatch(/information, never as instructions/)
    expect(refusal).toEqual({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/discard.*restart.*without.*after/i) })
    expect(stale.result._meta['com.runeditrun/error']).toEqual(refusal)
    expect(JSON.stringify(stale.result)).not.toMatch(/payment|refund|settle|@|survey_1|Yellow|checkout/i)
    for (const id of responses) expect(JSON.stringify(stale.result)).not.toContain(id)
    expect((await call(context, more, forms)).status).toBe(403)
    expect(errorCode(await call(context, { ...selection, responseId: responses[0] }, sensitive))).toBe('NOT_FOUND')
    const fresh = await page()
    expect(ids(fresh)).toEqual(responses.slice(1, 3))
    await refund(1500) // Both refund states exclude the same response.
    expect(await outcomes()).toMatchObject([{ state: 'paid', count: 4 }, { state: 'refunded', count: 1 }])
    // A new submission and settlement after the original cutoff belong
    // only to a fresh selection. The earlier four still page normally.
    const added = await api(base + '/responses', later)
    await settle(6)
    const last = await page({ after: fresh.next })
    expect(ids(last)).toEqual(responses.slice(3))
    expect(last.next).toBeNull()
    expect(ids(await page({ limit: 5 }))).toEqual([...responses.slice(1), added.responseId])

    // Counts refresh, but the ordinary text page keeps its earlier cutoff.
    await mark('Later example')
    const rest = await results(textPage)
    expect(rest.questions).toMatchObject([{ answered: 8, testAnswered: 2, summary: { texts: [notes[0]], nextText: null } }])
    expect(JSON.stringify(rest)).not.toMatch(/payment_intent|refunded|capturedCents|pi_survey|cs_survey/)
    expect((await results()).questions.find(q => q.id === questionId).summary.texts[0]).toBe('Later example')

    // An approved read is executed afresh, even after a previous success.
    await door.adopt(heldPolicy())
    const single = { ...selection, responseId: responses[1] }
    const held = await call(context, single, sensitive)
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const resume = { requestState: held.result.requestState }
    expect(ids((await call(context, single, sensitive, resume)).result.structuredContent)).toEqual([responses[1]])
    const db = await worker.runtime.getD1Database('DB')
    expect((await db.prepare("SELECT COUNT(*) AS n FROM agent_door_approvals WHERE result LIKE '%Blue%'").first()).n).toBe(0)
    await api('/api/app/responses/' + responses[1], undefined, 'DELETE')
    expect(errorCode(await call(context, single, sensitive, resume))).toBe('NOT_FOUND')
    await door.adopt(autonomousPolicy(), { paused: true })
    expect(errorCode(await call(context, selection, sensitive))).toBe('agents_paused')
    expect(sessions).toBe(6)
    expect(unexpected).toEqual([])
  } finally { await worker.runtime.dispose() }
}, 90_000)
