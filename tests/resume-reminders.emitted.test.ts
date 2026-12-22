import { createHmac, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { signedWorker } from './helpers/signed-worker'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { accessToken, autonomousPolicy, heldPolicy, seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { scoreForm } from './agent-door/follow-up-fixture.mjs'

const origin = 'https://forms.example.test'
const relay = 'https://mail.example.test/api/managed-mail/send'
const flowName = (verb: string) => 'pencil.flows.' + verb

contract(['PART-002', 'DIST-004', 'PAY-001'], 'requested reminders recover an invited save and the original unpaid checkout through the signed door', async () => {
  const messages: Array<{ to: string; text: string; subject: string }> = []
  const checkouts: URLSearchParams[] = [], expired: string[] = []
  const refusedCheckouts = new Map<string, string>()
  const outbound = async (request: Request) => {
    if (request.url === 'https://api.stripe.com/v1/checkout/sessions' && request.method === 'POST') {
      checkouts.push(new URLSearchParams(await request.text()))
      const id = 'cs_fixture_' + checkouts.length
      return Response.json({ id, status: 'open', payment_status: 'unpaid', livemode: false, url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
    }
    const end = request.url.match(/^https:\/\/api\.stripe\.com\/v1\/checkout\/sessions\/(cs_\w+)\/expire$/)
    if (end && request.method === 'POST') {
      expired.push(end[1])
      return Response.json({ id: end[1], status: 'expired', payment_status: 'unpaid', livemode: false })
    }
    if (request.url !== relay) throw new Error('Unexpected network destination')
    const message = await request.json()
    if (message.subject === 'Your requested reminder' && ['buyer@example.test', 'paid-first@example.test'].includes(message.to)
      && !refusedCheckouts.has(message.to)) {
      refusedCheckouts.set(message.to, message.text)
      return new Response(null, { status: 429, headers: { 'Retry-After': '0' } })
    }
    messages.push(message)
    if (message.to === 'lost@example.test' && message.subject === 'Your requested reminder') throw new Error('Lost reply')
    return new Response(null, { status: 202 })
  }
  const worker = await signedWorker(outbound)
  const { door, api } = worker
  try {
    const clock = (offset: number) => new Date(Date.now() + offset * 3600000).toISOString().slice(11, 16)
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(-2), sendingWindowEnd: clock(2) }, 'PUT')
    const tick = async () => expect((await (await worker.runtime.getWorker()).scheduled({ scheduledTime: Date.now() })).outcome).toBe('ok')
    const list = async (flowId: string) => {
      const response = await door.tool(flowName('resume_requests'), { flowId })
      expect(response.result?.isError, errorCode(response)).toBeFalsy()
      const page = response.result.structuredContent
      expect(/@|sessionId|sessionToken|answer[s"]|checkoutUrl|responseId|[a-f0-9]{64}/i.test(JSON.stringify(page))).toBe(false)
      return page.items
    }
    const send = (args: object) => door.tool(flowName('send_resume_reminder'), args)
    const proposal = ({ flowId, revisionId, requestId, review, version }: Record<string, unknown>) =>
      ({ flowId, revisionId, requestId, review, expected_revision: version, idempotency_key: randomUUID() })
    const invite = async (path: string, slug: string, name: string) => {
      const address = name + '@example.test'
      const { id } = await api('/api/app/distribution/contacts', { name: 'Synthetic recipient', email: address })
      await api(path + '/distribution', { contactIds: [id], commandKey: randomUUID() })
      const invitation = messages.find(item => item.to === address)!
      const invitationToken = invitation.text.match(/\/i\/([a-f0-9]+)/)![1]
      const optOut = invitation.text.match(/\/optout\/([a-f0-9]+)/)![1]
      const base = '/api/public/flows/' + slug
      const session = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
      const credentials = { invitationToken, sessionId: session.sessionId, sessionToken: session.sessionToken }
      return { base, credentials, address, id, optOut, loadTime: session.loadTime }
    }
    const reminders = () => messages.filter(message => message.subject === 'Your requested reminder')
    const resume = async (base: string, name: string) => {
      const mail = reminders().find(item => item.to === name + '@example.test')!
      const token = mail.text.match(/[?&]resume=([a-f0-9]{64})/)![1]
      expect(mail.text.includes('/optout/')).toBe(true)
      expect(mail.text.includes('Sent by Agent door conformance for ')).toBe(true)
      return api(base + '/resume', { token })
    }
    const form = await scoreForm(api)
    const { path, flowId, slug, steps } = form
    const base = '/api/public/flows/' + slug
    const answers = [{ stepId: steps[0].id, value: 3 }]
    const save = async (name: string, optIn = true) => {
      const { credentials, address, id, optOut, loadTime } = await invite(path, slug, name)
      const commandKey = randomUUID()
      await api(base + '/sessions/save', { ...credentials, email: address, currentStepId: steps[1].id, commandKey, answers })
      const request = { ...credentials, commandKey, kind: 'form' }
      if (optIn) expect(await api(base + '/resume/reminder', request)).toEqual({ requested: true })
      return { credentials, id, optOut, loadTime, request }
    }
    const privateSave = await save('private', false)
    const anonymous = await api(base + '/sessions', { source: 'direct', deviceClass: 'mobile' })
    await api(base + '/sessions/save', { ...anonymous, email: 'private@example.test', currentStepId: steps[1].id,
      commandKey: privateSave.request.commandKey, answers })
    const refused = await door.request(base + '/resume/reminder', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...privateSave.request, sessionId: anonymous.sessionId, sessionToken: anonymous.sessionToken }) })
    expect(refused.status).toBe(400)
    const other = await invite(path, slug, 'other')
    const wrong = { ...other.credentials, commandKey: randomUUID() }
    await api(base + '/sessions/save', { ...wrong, email: 'private@example.test', currentStepId: steps[1].id, answers })
    const mismatch = await door.request(base + '/resume/reminder', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...wrong, kind: 'form' }) })
    expect(mismatch.status).toBe(400)
    expect(await list(flowId)).toEqual([])

    const willing = await save('willing')
    await api(base + '/resume/reminder', willing.request)
    const [item] = await list(flowId)
    expect(item).toMatchObject({ kind: 'form', progress: 'unfinished', delivery: 'requested' })
    const args = proposal(item)
    const reader = await accessToken(door, { scope: 'pencil.audience.read' })
    expect((await door.tool(flowName('send_resume_reminder'), args, { token: reader })).status).toBe(403)
    await door.adopt(heldPolicy())
    const held = await send(args)
    expect(held.result?.resultType, errorCode(held)).toBe('input_required')
    await tick()
    expect(reminders()).toHaveLength(0)
    const approved = (await door.decideApproval(held)).body.approval
    expect(approved.state, approved.code).toBe('executed')
    expect((await list(flowId))[0].delivery).toBe('queued')
    const audit = await api('/api/app/audit?flowId=' + flowId + '&limit=100')
    const activity = audit.rows.find((row: { kind: string }) => row.kind === 'flow.resume_queued')
    expect(activity.actor.name).toContain(' for ')
    expect(activity.details.approvedBy).toBeTruthy()
    await worker.restart()
    await Promise.all([tick(), tick()])
    expect((await list(flowId))[0]).toMatchObject({ delivery: 'accepted', progress: 'unfinished', review: null })
    expect(reminders().length).toBe(1)
    expect((await send(args)).result?.isError).toBeFalsy()
    const restored = await resume(base, 'willing')
    expect(restored.state).toBe('open')
    expect(restored.sessionId === willing.credentials.sessionId).toBe(true)
    expect(restored.answers).toEqual(answers)
    expect(restored.currentStepId).toBe(steps[1].id)

    await door.adopt(autonomousPolicy())
    const webhookSecret = 'whsec_' + randomUUID()
    await api('/api/app/connections/payment', { secretKey: 'rk_test_' + randomUUID().replaceAll('-', ''), webhookSecret }, 'PUT')
    const tools = (await door.mcp('tools/list')).result.tools
    const examples = tools.find((tool: { name: string }) => tool.name === flowName('add_step')).inputSchema.properties.step.examples
    const purchase = await api('/api/app/flows', { title: 'Workshop', slug: 'workshop' })
    const orderPath = '/api/app/flows/' + purchase.id
    const draft = () => api(orderPath + '/draft')
    for (const step of examples) await api(orderPath + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
    const order = await draft()
    await api(orderPath + '/publish', { expectedVersion: order.flow.draftVersion })
    const buyer = await invite(orderPath, 'workshop', 'buyer')
    await api(buyer.base + '/sessions/advance', { ...buyer.credentials, stepId: order.steps[1].id })
    const paidFirst = await invite(orderPath, 'workshop', 'paid-first')
    await api(paidFirst.base + '/sessions/advance', { ...paidFirst.credentials, stepId: order.steps[1].id })
    const completed = await save('completed')
    const racing = await save('racing')
    await new Promise(resolve => setTimeout(resolve, 5100))
    const complete = (credentials: object, loadTime: string) => api(base + '/responses', {
      ...credentials, loadTime, idempotencyKey: randomUUID(), answers: [...answers, { stepId: steps[1].id, value: false }],
    })
    expect((await complete({ sessionId: restored.sessionId, sessionToken: restored.sessionToken,
      invitationToken: restored.invitationToken }, restored.loadTime)).disposition).toBe('released')
    expect((await list(flowId))[0]).toMatchObject({ delivery: 'accepted', progress: 'completed' })
    const receipt = await api(buyer.base + '/responses', { ...buyer.credentials, loadTime: buyer.loadTime,
      idempotencyKey: randomUUID(), answers: [{ stepId: order.steps[0].id, value: true }] })
    expect(receipt.payment?.state).toBe('pending')
    expect(await list(purchase.id)).toEqual([])
    await api(buyer.base + '/resume/reminder', { ...buyer.credentials, kind: 'checkout', checkoutSessionId: receipt.payment.checkoutSessionId })
    const checkoutArgs = proposal((await list(purchase.id))[0])
    const audienceOnly = await door.tool(flowName('resume_requests'), { flowId: purchase.id }, { token: reader })
    expect(audienceOnly.result.structuredContent.items).toEqual([])
    const writer = await accessToken(door, { scope: 'pencil.audience.write' })
    expect((await door.tool(flowName('send_resume_reminder'), checkoutArgs, { token: writer })).result.isError).toBe(true)
    const queued = await send(checkoutArgs)
    expect(queued.result?.structuredContent?.delivery, errorCode(queued)).toBe('queued')
    const doneArgs = proposal((await list(flowId))[1])
    expect((await send(doneArgs)).result?.structuredContent?.delivery).toBe('queued')
    await complete(completed.credentials, completed.loadTime)
    await Promise.all([tick(), tick()])
    expect((await list(flowId))[1]).toMatchObject({ delivery: 'cancelled', progress: 'completed' })
    const [retry] = await list(purchase.id)
    expect(retry).toMatchObject({ requestId: checkoutArgs.requestId, delivery: 'rate_limited', progress: 'unfinished' })
    expect((await door.tool(flowName('resume_requests'), { flowId: purchase.id }, { token: reader })).result.structuredContent.items).toEqual([])
    expect((await door.tool(flowName('send_resume_reminder'), proposal(retry), { token: writer })).result.isError).toBe(true)
    expect((await send(proposal(retry))).result.structuredContent.delivery).toBe('queued')
    await tick()
    expect(reminders().find(item => item.to === 'buyer@example.test')?.text === refusedCheckouts.get('buyer@example.test')).toBe(true)
    expect((await resume(buyer.base, 'buyer')).checkoutUrl === receipt.payment.checkoutUrl).toBe(true)
    expect((await resume(base, 'buyer')).state).toBe('unavailable')
    const settle = async (id: string) => {
      const at = seconds()
      const body = JSON.stringify({ type: 'checkout.session.completed', id: 'evt_' + randomUUID(), created: at, livemode: false,
        data: { object: { id, payment_status: 'paid', payment_intent: 'pi_' + id,
          amount_subtotal: 1900, amount_total: 1900, total_details: { amount_discount: 0, amount_tax: 0 } } } })
      const signature = createHmac('sha256', webhookSecret).update(at + '.' + body).digest('hex')
      const settled = await door.request('/api/public/payments/stripe', { method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + at + ',v1=' + signature } })
      expect((await settled.json()).outcome).toBe('applied')
    }
    const reminderToken = (to: string) => reminders().find(message => message.to === to)!.text.match(/[?&]resume=([a-f0-9]{64})/)![1]
    const end = { kind: 'reminder', token: reminderToken(buyer.address) }
    const denied = async (root: string, token: string) => {
      const result = await door.request(root + '/payments/end', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...end, token }) })
      expect(result.status).toBe(404)
      expect(Object.keys(await result.json()).sort()).toEqual(['error', 'message'])
    }
    await denied(base, end.token)
    await denied(base, reminderToken('willing@example.test'))
    expect(expired).toEqual([])
    expect(await api(buyer.base + '/payments/end', end)).toEqual({ state: 'cancelled' })
    expect((await resume(buyer.base, 'buyer')).state).toBe('unavailable')
    await denied(buyer.base, end.token)
    expect(expired).toEqual([receipt.payment.checkoutSessionId])
    // A late signed capture for this exact session still belongs to this buyer.
    await settle(receipt.payment.checkoutSessionId)
    expect((await resume(buyer.base, 'buyer')).state).toBe('unavailable')
    expect((await list(purchase.id))[0]).toMatchObject({ delivery: 'accepted', progress: 'paid', review: null })
    expect(checkouts.length).toBe(1)
    expect(checkouts[0].get('line_items[0][price_data][unit_amount]')).toBe('1900')
    expect(reminders().length).toBe(2)
    const paymentReturn = new URL(checkouts[0].get('success_url')!)
    const received = await api(buyer.base + '/payments/return', { outcome: 'success', token: paymentReturn.searchParams.get('payment-key') })
    expect(received.state).toBe('completed')
    expect(received.payment.state).toBe('paid')

    // An independently opened checkout settles after approval but before the timer.
    const second = await api(paidFirst.base + '/responses', { ...paidFirst.credentials, loadTime: paidFirst.loadTime,
      idempotencyKey: randomUUID(), answers: [{ stepId: order.steps[0].id, value: true }] })
    await api(paidFirst.base + '/resume/reminder', { ...paidFirst.credentials, kind: 'checkout', checkoutSessionId: second.payment.checkoutSessionId })
    expect((await send(proposal((await list(purchase.id))[1]))).result.structuredContent.delivery).toBe('queued')
    await tick()
    const beforePayment = (await list(purchase.id))[1]
    expect(beforePayment.delivery).toBe('rate_limited')
    expect((await send(proposal(beforePayment))).result.structuredContent.delivery).toBe('queued')
    await settle(second.payment.checkoutSessionId)
    await tick()
    expect((await list(purchase.id))[1]).toMatchObject({ delivery: 'cancelled', progress: 'paid', review: null })
    expect(reminders().length).toBe(2)
    const queueLast = async () => {
      const args = proposal((await list(flowId)).at(-1))
      const result = await send(args)
      expect(result.result?.structuredContent?.delivery, errorCode(result)).toBe('queued')
      return args
    }
    // Whichever wins the final claim, completion never triggers another attempt.
    await queueLast()
    await Promise.all([complete(racing.credentials, racing.loadTime), tick(), tick()])
    const race = (await list(flowId)).at(-1)
    expect(race.progress).toBe('completed')
    expect(['cancelled', 'accepted']).toContain(race.delivery)
    expect(reminders().filter(row => row.to === 'racing@example.test').length).toBe(Number(race.delivery === 'accepted'))
    const sent = reminders().length
    const withdrawn = await save('withdrawn')
    await queueLast()
    await api(base + '/resume/reminder', { kind: 'withdraw', invitationToken: withdrawn.credentials.invitationToken })
    expect((await list(flowId)).at(-1)).toMatchObject({ delivery: 'cancelled', progress: 'withdrawn', review: null })
    const privateLink = messages.find(row => row.to === 'withdrawn@example.test' && row.text.includes('?resume='))!
    const privateToken = privateLink.text.match(/[?&]resume=([a-f0-9]{64})/)![1]
    expect((await api(base + '/resume', { token: privateToken })).state).toBe('open')
    const suppressed = await save('suppressed')
    await queueLast()
    await api('/api/public/optout', { token: suppressed.optOut })
    expect((await list(flowId)).at(-1)).toMatchObject({ delivery: 'cancelled', reason: 'suppressed', review: null })
    const erased = await save('erased')
    const erasedArgs = await queueLast()
    await api('/api/app/distribution/contacts/' + erased.id + '/erase', { confirm: true })
    expect((await list(flowId)).some((row: { requestId: string }) => row.requestId === erasedArgs.requestId)).toBe(false)
    await save('window')
    await queueLast()
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(1), sendingWindowEnd: clock(2) }, 'PUT')
    await tick()
    const window = (await list(flowId)).at(-1)
    expect(window.delivery).toBe('queued')
    expect(Date.parse(window.scheduledFor)).toBeGreaterThan(Date.now())
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(-2), sendingWindowEnd: clock(2) }, 'PUT')
    await save('paused')
    await queueLast()
    await api('/agents/api/pause', { paused: true })
    await tick()
    await api('/agents/api/pause', { paused: false })
    expect((await list(flowId)).at(-1)).toMatchObject({ delivery: 'cancelled', review: null })
    await save('revoked')
    const revokedArgs = await queueLast()
    await door.adopt(autonomousPolicy(), { revision: door.revision, revoked: { agents: [], consents: [door.consent] } })
    await tick()
    // The withdrawn consent stays withdrawn: a new connection neither sees nor revives what it queued.
    door.consent = randomUUID()
    await door.adopt(autonomousPolicy())
    expect((await list(flowId)).some((row: { requestId: string }) => row.requestId === revokedArgs.requestId)).toBe(false)
    expect(await (await worker.runtime.getD1Database('DB')).prepare('SELECT delivery FROM resume_reminders WHERE id=?')
      .bind(revokedArgs.requestId).first('delivery')).toBe('cancelled')
    expect(reminders().length).toBe(sent)

    await save('lost')
    const uncertain = await queueLast()
    await tick()
    await worker.restart()
    expect((await list(flowId)).at(-1)).toMatchObject({ delivery: 'unknown', review: null })
    expect((await send(uncertain)).result?.isError).toBeFalsy()
    expect((await send({ ...uncertain, idempotency_key: randomUUID() })).result.isError).toBe(true)
    await tick()
    expect(reminders().length).toBe(sent + 1)

    await save('stale')
    await queueLast()
    await api(path + '/publish', { expectedVersion: (await api(path + '/draft')).flow.draftVersion })
    await tick()
    expect((await list(flowId)).at(-1)).toMatchObject({ progress: 'unavailable', delivery: 'cancelled', review: null })
    await save('stopped')
    await queueLast()
    await worker.link(2, true)
    await worker.restart()
    await tick()
    expect(reminders().length).toBe(sent + 1)
    expect(refusedCheckouts.size).toBe(2)
    expect(checkouts.length).toBe(2)
    expect(door.points.every(point => point.ok)).toBe(true)
  } finally { await worker.runtime.dispose() }
}, 60_000)
