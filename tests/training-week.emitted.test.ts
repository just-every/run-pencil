import { createHmac, randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { expect, vi } from 'vitest'
import { contract } from '../src/test/contract'
import { signedWorker } from './helpers/signed-worker'
import { autonomousPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import stripe from './agent-door/stripe-network.mjs'
import { address, bookings, friday, invited, messages, surveys } from './agent-door/training-week.mjs'

// Run the week again after a build. WEEK_TRACE keeps every call, answer and turn of it:
// WEEK_TRACE=/path/week.json pnpm exec vitest run tests/training-week.emitted.test.ts
const trace: unknown[] = []
const say = (who: string, what: string, detail?: unknown) => trace.push({ at: new Date().toISOString().slice(0, 16), who, what, detail })

contract(['RSLT-001', 'RSLT-002', 'PAY-005', 'DIST-005', 'ANLY-001'], 'an agent runs a training company’s forms for a week and reports who started, stopped, paid and asked to be left alone, and Pencil’s own analysis waits while the Business has paused agents', async () => {
  const mail: Array<{ to: string; subject: string; text: string }> = [], modelCalls: string[] = []
  const at = (time: string) => vi.setSystemTime(new Date('2030-03-' + time + ':00.000Z'))
  const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000)
  vi.useFakeTimers({ toFake: ['Date'] })
  at('04T08:00')
  const worker = await signedWorker(async request => {
    if (request.url.startsWith('https://api.stripe.com/')) return stripe.fetch(request)
    if (request.url.startsWith('https://model.larkfield-week.example/')) {
      modelCalls.push(await request.text())
      return Response.json({ usage: { input_tokens: 90, output_tokens: 20 }, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ outcome: 'insufficient_evidence', reason: 'Too few answers agree.', themes: [], recommendations: [] }) }] }] })
    }
    mail.push(await request.json())
    return new Response(null, { status: 202 })
  })
  try {
    const { api, door } = worker
    const tick = async () => expect((await (await worker.runtime.getWorker()).scheduled({ scheduledTime: new Date() })).outcome).toBe('ok')
    // ---- the owner's own preparation
    await api('/api/app/workspace', { timeZone: 'Europe/London', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, 'PUT')
    const webhookSecret = 'whsec_' + randomUUID()
    await api('/api/app/connections/payment', { secretKey: ['rk', 'live', randomUUID().replaceAll('-', '')].join('_'), webhookSecret }, 'PUT')
    await door.adopt({ ...autonomousPolicy(), rules: [{ id: 'all', class: '*', do: 'autonomous' },
      { id: 'money', class: 'money', do: 'approval', approver: ['sponsor'], wait: 'PT8H' },
      { id: 'deletion', class: 'destructive', do: 'approval', approver: ['sponsor'], wait: 'PT8H' }] })
    say('owner', 'connected Stripe, set London time, policy: money and deletion need approval')

    // ---- the agent
    const flow = (verb: string) => 'pencil.flows.' + verb
    const ask = async (verb: string, args: object, options = {}) => {
      const answer = await door.tool(flow(verb), args, options)
      const code = errorCode(answer)
      say('agent', verb, { args, ...(code ? { refused: code, meta: answer.result?._meta?.['com.runeditrun/error'], body: answer.body?.error } : { result: answer.result?.structuredContent ?? answer.result }) })
      return answer
    }
    const call = async (verb: string, args: object) => {
      const answer = await ask(verb, args)
      expect(errorCode(answer), verb).toBeNull()
      return answer.result.structuredContent
    }
    const draft = (flowId: string) => call('read', { flowId })
    const build = async (title: string, slug: string, steps: object[]) => {
      const { id: flowId } = await call('create', { title, slug, idempotency_key: randomUUID() })
      let v = (await draft(flowId)).flow.draftVersion
      for (const step of steps) v = (await call('add_step', { flowId, expectedVersion: v, expected_revision: v, idempotency_key: randomUUID(),
        step: typeof step === 'function' ? step(await draft(flowId)) : step })).draftVersion
      return flowId
    }
    const publish = async (flowId: string) => {
      const { draftVersion: v, slug } = (await draft(flowId)).flow
      const { publicUrl } = await call('publish', { flowId, expectedVersion: v, expected_revision: v, idempotency_key: randomUUID() })
      const { flow } = await draft(flowId)
      // The address the agent passes on is the page people really open.
      expect([publicUrl, flow.publicUrl]).toEqual(Array(2).fill(`https://forms.example.test/f/${slug}`))
      expect((await door.request('/f/' + slug)).status).toBe(200)
      return flow.currentPublishedRevisionId as string
    }
    at('04T08:40')
    const booking = await build('First aid at work, 18 March', 'first-aid-18-march', [
      { kind: 'question', questionType: 'short_text', prompt: 'Your name', required: true },
      { kind: 'question', questionType: 'email', prompt: 'Your email', required: true },
      { kind: 'question', questionType: 'number', prompt: 'How many places?', required: true, questionSettings: { min: 1, max: 4, decimalPlaces: 0 } },
      { kind: 'question', questionType: 'consent', prompt: 'Order terms', required: true, questionSettings: { statement: 'I agree to buy these places at USD 240 each. Full refund until 7 days before the course.' } },
      ((d: { steps: Array<{ id: string }> }) => ({ kind: 'payment', questionType: null, prompt: 'Review your booking', questionSettings: { payment: {
        products: [{ id: 'place', name: 'First aid place, 18 March', unitAmount: 24000, quantityStepId: d.steps[2].id }], options: [], minimum: 24000, maximum: 96000 } } })) as unknown as object,
      { kind: 'completion', questionType: null, prompt: 'Thank you. See you on 18 March.' },
    ])
    const survey = await build('How was your first aid course?', 'first-aid-survey', [
      { kind: 'question', questionType: 'csat', prompt: 'How satisfied were you with the course?', required: true },
      { kind: 'question', questionType: 'yes_no', prompt: 'Was the pace different from what you expected?', required: true },
      { kind: 'question', questionType: 'long_text', prompt: 'What should we change?', required: false },
      { kind: 'question', questionType: 'consent', prompt: 'Can we email you about this?', required: false, questionSettings: { purpose: 'feedback_follow_up', statement: 'Please email me about this feedback.' } },
      { kind: 'completion', questionType: null, prompt: 'Thank you' },
    ])
    const contact = await build('Contact Larkfield Training', 'contact-larkfield', [
      { kind: 'question', questionType: 'short_text', prompt: 'Your name', required: true },
      { kind: 'question', questionType: 'email', prompt: 'Your email', required: true },
      { kind: 'question', questionType: 'single_choice', prompt: 'What is it about?', required: true, choices: ['A course', 'A payment', 'My data'].map(label => ({ label, value: label.toLowerCase().replaceAll(' ', '-') })) },
      { kind: 'question', questionType: 'long_text', prompt: 'Your message', required: true },
      { kind: 'completion', questionType: null, prompt: 'Thank you. We reply within one working day.' },
    ])
    const bookingRevision = await publish(booking), firstSurvey = await publish(survey), contactRevision = await publish(contact)
    at('04T09:30')
    for (const name of invited) await call('invite', { flowId: survey, revisionId: firstSurvey, expected_revision: firstSurvey, idempotency_key: randomUUID(),
      recipient: { email: address(name), authorized: true, reminder: true, reference: randomUUID() } })
    await tick()
    say('mail', 'sent', mail.length)

    // ---- respondents, through the public form
    const visit = async (slug: string, invitation?: string, first = false) => {
      const invites = mail.filter(row => row.to === invitation && row.text.includes('/i/'))
      const invitationToken = invitation && invites.at(first ? 0 : -1)!.text.match(/\/i\/([a-f0-9]{64})/)![1]
      const base = '/api/public/flows/' + slug
      const form = invitationToken ? await api('/api/public/invitations/' + invitationToken) : await api(base)
      const shown = form.publicFlow ?? form.flow?.steps ? form.publicFlow ?? form : form
      const revisionId = shown.revision?.id ?? form.revision.id
      const { loadTime } = await api(base + '/views', { revisionId, source: 'direct', ...(invitationToken && { invitationToken }) })
      later(20)
      const { sessionId, sessionToken } = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', ...(invitationToken && { invitationToken }) })
      const { steps, choices } = shown as { steps: Array<{ id: string; prompt: string }>; choices: Array<{ id: string; label: string; stepId: string }> }
      const credentials = { sessionId, sessionToken, ...(invitationToken && { invitationToken }) }
      return { base, credentials, loadTime, steps, choice: (label: string) => choices.find(choice => choice.label === label)?.id ?? null,
        async reach(index: number) { for (const step of steps.slice(1, index + 1)) { later(15); await api(base + '/sessions/advance', { sessionId, sessionToken, stepId: step.id }) } },
        async submit(values: unknown[]) {
          later(15)
          return api(base + '/responses', { ...credentials, loadTime, idempotencyKey: randomUUID(),
            answers: values.map((value, i) => ({ stepId: steps[i].id, value })).filter(row => row.value !== undefined) })
        } }
    }
    const event = async (type: string, id: string, object: object) => {
      const created = Math.floor(Date.now() / 1000), body = JSON.stringify({ id: 'evt_' + randomUUID(), type, created, livemode: true, data: { object: { id, ...object } } })
      const signature = createHmac('sha256', webhookSecret).update(created + '.' + body).digest('hex')
      const answer = await door.request('/api/public/payments/stripe', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + created + ',v1=' + signature } })
      expect((await answer.json()).outcome).toBe('applied')
    }
    type Act = { at: string; run: () => Promise<unknown> }
    const acts: Act[] = []
    let quinn: object | undefined
    for (const row of bookings) acts.push({ at: row.at, run: async () => {
      const page = await visit('first-aid-18-march')
      if (row.leaves) { await page.reach({ email: 1, terms: 3, payment: 4 }[row.leaves]!); return say('visitor', 'left the booking at ' + row.leaves) }
      await page.reach(4)
      const { responseId, payment } = await page.submit([row.name, address(row.name!.split(' ')[0].toLowerCase()), row.places, true])
      const object = { client_reference_id: responseId, metadata: { pencil_response: responseId, pencil_attempt: '1' } }
      later(60)
      if (row.pays === false) return acts.push({ at: '07T10:47', run: () => event('checkout.session.expired', payment.checkoutSessionId, { ...object, status: 'expired', payment_status: 'unpaid' }) })
      const amount = row.places! * 24000
      await event('checkout.session.completed', payment.checkoutSessionId, { ...object, payment_status: 'paid', currency: 'usd', payment_intent: 'pi_' + responseId, amount_subtotal: amount, amount_total: amount })
      say('buyer', row.name + ' paid', amount)
    } })
    for (const row of surveys) acts.push({ at: row.at, run: async () => {
      const page = await visit('first-aid-survey', address(row.name), row.oldLink)
      if (row.saves) {
        await page.reach(1)
        const commandKey = randomUUID(), { invitationToken, ...session } = page.credentials
        await api(page.base + '/sessions/save', { ...session, invitationToken, email: address(row.name), currentStepId: page.steps[1].id, commandKey, answers: [{ stepId: page.steps[0].id, value: row.csat }] })
        quinn = page.credentials
        await api(page.base + '/resume/reminder', { ...session, invitationToken, commandKey, kind: 'form' })
        return say('respondent', row.name + ' saved half way and asked for a reminder')
      }
      if (row.leaves) { await page.reach(2); return say('respondent', row.name + ' left at the text question') }
      await page.reach(3)
      const pace = typeof row.pace === 'string' ? page.choice(row.pace) : row.pace
      if (pace === null) say('respondent', row.name + ' was shown the old pace question')
      await page.submit([row.csat, pace ?? true, row.text, row.help ?? false])
      say('respondent', row.name + ' answered ' + page.steps[1].prompt)
    } })
    for (const row of messages) acts.push({ at: row.at, run: async () => {
      const page = await visit('contact-larkfield')
      if (row.leaves) { await page.reach(3); return say('visitor', 'left the contact form at the message') }
      await page.reach(3)
      await page.submit([row.name, address(row.name!.split(' ')[0].toLowerCase()), page.choice(row.topic!), row.message])
      say('writer', row.name + ': ' + row.message)
    } })
    const until = async (time: string) => {
      for (;;) {
        acts.sort((a, b) => a.at.localeCompare(b.at))
        if (!acts.length || acts[0].at > time) break
        const act = acts.shift()!
        at(act.at); await act.run(); await tick()
      }
      at(time); await tick()
    }
    const approve = async (held: Awaited<ReturnType<typeof ask>>) => {
      const { body } = await door.decideApproval(held)
      say('owner', 'approved', { state: body.approval.state, code: body.approval.code })
      return body.approval
    }

    // Tuesday: someone says they paid twice. The message, not a guess, leads to the orders.
    await until('05T11:00')
    const inbox = (await draft(contact)).stepIds as string[]
    const messagesNow = async () => (await call('response_context', { flowId: contact, revisionId: contactRevision, questionIds: [0, 2, 3].map(i => inbox[i]) })).items as
      Array<{ responseId: string; answers: Array<{ value: string }> }>
    const message = async (words: string) => (await messagesNow()).find(item => item.answers[2].value.includes(words))!
    // The address itself stays out of every read, and the refusal says so.
    const all = await ask('response_context', { flowId: contact, revisionId: contactRevision, questionIds: inbox.slice(0, 4) })
    expect(all.result._meta['com.runeditrun/error'].message).toContain('Email and other contact questions stay out')
    const refund = async (item: { responseId: string }, bought: number[], amountCents: number, reason: string) => {
      const { orders } = await call('buyer_orders', { responseId: item.responseId })
      expect(orders.map((row: { capturedCents: number }) => row.capturedCents)).toEqual(bought)
      expect(JSON.stringify(orders)).not.toContain('@')
      const { order, revision } = orders[0]
      const args = { order, amountCents, reason, expected_revision: revision, idempotency_key: randomUUID() }
      const held = await ask('refund_order', args)
      later(1200)
      expect((await approve(held)).state).toBe('executed')
      expect(await call('refund_order', args)).toMatchObject({ status: 'succeeded', requestedCents: amountCents })
    }
    await refund(await message('charged twice'), [24000, 24000], 24000, 'Charged twice for one place. Returns the second payment.')

    // Wednesday: the pace question is unclear. Send what was asked for first, then change it.
    await until('06T09:06')
    await call('results', { flowId: survey, revisionId: firstSurvey })
    const [saved] = (await call('resume_requests', { flowId: survey })).items
    await call('send_resume_reminder', { flowId: survey, revisionId: saved.revisionId, requestId: saved.requestId, review: saved.review, expected_revision: saved.version, idempotency_key: randomUUID() })
    await until('06T09:20')
    const link = mail.findLast(row => row.to === address('quinn') && row.text.includes('resume='))!.text.match(/[?&]resume=([a-f0-9]{64})/)![1]
    const back = await api('/api/public/flows/first-aid-survey/resume', { token: link })
    later(40)
    await api('/api/public/flows/first-aid-survey/responses', { ...quinn!, sessionId: back.sessionId, sessionToken: back.sessionToken, loadTime: back.loadTime, idempotencyKey: randomUUID(),
      answers: [...back.answers, { stepId: back.currentStepId, value: false }] })
    say('respondent', 'quinn came back from the reminder and finished')
    await until('06T09:30')
    const s = await draft(survey), v = s.flow.draftVersion
    await call('update_step', { flowId: survey, stepId: s.steps[1].id, expectedVersion: v, expected_revision: v, idempotency_key: randomUUID(),
      prompt: 'How was the pace of the course?', required: true, questionType: 'single_choice', choices: ['Too slow', 'About right', 'Too fast'].map(label => ({ label, value: label.toLowerCase().replaceAll(' ', '-') })) })
    const secondSurvey = await publish(survey)
    const people = async (revisionId: string) => (await call('audience', { flowId: survey, revisionId })).members as
      Array<{ contactId: string; contactVersion: string; response: string; canInvite: boolean; replyToResponseId: string | null }>
    const waiting = new Set((await people(firstSurvey)).filter(row => row.response === 'not-started').map(row => row.contactId))
    for (const row of await people(secondSurvey)) if (row.canInvite && waiting.has(row.contactId)) await call('invite', { flowId: survey, revisionId: secondSurvey,
      contactId: row.contactId, contactVersion: row.contactVersion, expected_revision: secondSurvey, idempotency_key: randomUUID() })
    await until('06T10:00')
    const goodbye = mail.findLast(row => row.to === address('viktor'))!.text.match(/\/optout\/([a-f0-9]+)/)![1]
    await api('/api/public/optout', { token: goodbye })
    say('respondent', 'viktor used the opt-out link')
    await until('06T17:00')
    await message('delete everything')
    await api('/api/app/privacy/erase', { identifier: address('lena'), confirm: true })
    say('owner', 'erased lena in Privacy requests')

    await until('07T09:05')
    const enough = await message('stop emailing')
    expect(await call('stop_email', { responseId: enough.responseId, idempotency_key: randomUUID() })).toEqual({ _notice: expect.any(String), responseId: enough.responseId, stopped: true })
    const afterStop = mail.length
    await refund(await message('refund one place'), [72000], 24000, 'One of three attendees cannot come.')
    await until('07T12:00')
    const asked = (await draft(survey)).stepIds as string[]
    const help = (await call('response_context', { flowId: survey, revisionId: secondSurvey, questionIds: [0, 2, 3].map(i => asked[i]) })).items
      .find((item: { permission: string; answers: Array<{ value: unknown }> }) => item.permission === 'permitted')
    const { sponsorId } = await call('follow_up_queue', { flowId: survey })
    const target = { flowId: survey, revisionId: secondSurvey, responseId: help.responseId }
    await call('assign_follow_up', { ...target, version: help.workflow.version, expected_revision: help.workflow.version, assigneeId: sponsorId,
      start: { responseVersion: help.responseVersion, deadlineHours: 24 }, idempotency_key: randomUUID() })
    const ready = await call('follow_up', target)
    await call('send_follow_up', { ...target, review: ready.review, expected_revision: ready.version, idempotency_key: randomUUID() })
    await until('07T12:05')
    await call('follow_up', target)

    // Friday: what the agent tells its owner.
    await until('08T15:00')
    type Question = { prompt: string; dropped: number; stoppedHere: number; summary: { texts?: string[] }; distribution: Array<{ label: string; count: number }> }
    const report = async (flowId: string, revisionId?: string) => {
      const { sessions, questions } = await call('results', { flowId, revisionId }) as { sessions: { starts: number; completed: number; unfinished: number }; questions: Question[] }
      expect(questions.every(question => question.dropped === 0)).toBe(true)
      return { started: sessions.starts, finished: sessions.completed, unfinished: sessions.unfinished,
        stopped: Object.fromEntries(questions.filter(question => question.stoppedHere).map(question => [question.prompt, question.stoppedHere])),
        pace: Object.fromEntries(questions.filter(question => /pace/.test(question.prompt)).flatMap(question => question.distribution.map(row => [row.label, row.count]))) }
    }
    expect({ booking: await report(booking), survey: await report(survey), before: await report(survey, firstSurvey), after: await report(survey, secondSurvey), contact: await report(contact) })
      .toEqual(friday.forms)
    const { offers } = await call('payment_outcomes', { flowId: booking, revisionId: bookingRevision })
    const money = (key: 'capturedCents' | 'refundedCents') => offers[0].outcomes.reduce((sum: number, row: Record<string, number | null>) => sum + (row[key] ?? 0), 0)
    expect({ captured: money('capturedCents'), refunded: money('refundedCents') }).toEqual(friday.money)
    expect((await messagesNow()).map(item => item.answers[0].value).sort()).toEqual(['Dev Patel', 'Farida Khan', 'Marco', 'Priya'])
    // Nobody who asked to be left alone heard from the company again.
    expect(mail.slice(afterStop).filter(row => row.to === address('marco'))).toEqual([])
    expect(mail.filter(row => row.to === address('viktor'))).toHaveLength(2)
    expect((await people(secondSurvey)).filter(row => row.canInvite)).toHaveLength(4)
    say('mail', 'all', mail.map(row => row.to + ' | ' + row.subject))

    // Over the weekend the owner pauses agents in the Business, and the survey closes. Pencil's own AI stands still as well.
    await api('/api/app/connections/analysis', { provider: 'compatible', model: 'stand-in', baseUrl: 'https://model.larkfield-week.example/v1', apiKey: 'invented' }, 'PUT')
    await api('/api/app/analysis/policies', { autorunEnabled: true, autorunMinimum: 3, disclosureThreshold: 3, selection: 'highest-impact' }, 'PUT')
    await door.adopt(door.document, { paused: true })
    await api(`/api/app/flows/${survey}/close`, {})
    await tick()
    for (const time of ['10T09:00', '12T09:00']) { at(time); await worker.open(); await tick() }
    const analysis = () => api('/api/app/analysis') as Promise<{ provider: { hold?: string[] }; waiting: unknown[]; runs: Array<{ state: string; trigger: string }> }>
    expect(await analysis()).toMatchObject({ provider: { hold: ['business'] }, waiting: [{ revisionId: secondSurvey }, { revisionId: firstSurvey }], runs: [] })
    const pressed = await door.personRequest('/api/app/analysis', { method: 'POST', body: JSON.stringify({ flowId: survey, revisionId: secondSurvey }) })
    expect([pressed.status, modelCalls.length]).toEqual([409, 0])
    // Resumed five days later, each published version of the closed survey is analysed once.
    await door.adopt(door.document, { paused: false })
    await tick(); later(60); await tick()
    expect((await analysis()).runs).toMatchObject(Array(2).fill({ state: 'insufficient_evidence', trigger: 'autorun' }))
    expect(modelCalls).toHaveLength(2)
  } finally {
    if (process.env.WEEK_TRACE) writeFileSync(process.env.WEEK_TRACE, JSON.stringify(trace, null, 1))
    vi.useRealTimers()
    await worker.runtime.dispose()
  }
}, 120_000)
