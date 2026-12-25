import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'
import manifest from '../seed.json'

contract(['RESP-020', 'LANG-002'], 'an agent writes the form’s messages, and the respondent’s confirmation leaves through the Managed mail relay and is recorded as sent', async () => {
  const mail: Array<{ to: string; subject: string; text: string }> = []
  const { door, api, email, runtime } = await signedWorker(async request => {
    mail.push(await request.json() as typeof mail[number])
    return new Response(null, { status: 202 })
  })
  try {
    const call = async (verb: string, args: object) => (await door.tool('pencil.flows.' + verb, { ...args, idempotency_key: randomUUID() })).result.structuredContent
    const { id: flowId } = await call('create', { title: 'Summer places', slug: 'places' })
    const add = (version: number, step: object) => call('add_step', { flowId, expectedVersion: version, expected_revision: version, step })
    const { step } = await add(0, { kind: 'question', questionType: 'email', prompt: 'Your email', required: true })
    await add(1, { kind: 'completion', questionType: null, prompt: 'Thank you' })
    const path = `/api/app/flows/${flowId}`
    // The owner's own answer copy is a second choice. New wording from an agent keeps it.
    const guard = (version: number) => ({ flowId, expectedVersion: version, expected_revision: version })
    const own = await api(path + '/draft/settings', { expectedVersion: 2, settings: { identityMode: 'anonymous', hiddenFields: [], text: { closedMessage: 'See you next summer.' },
      confirmation: { enabled: true, includeAnswers: true, answerTypes: ['email'], emailStepId: step.id, subject: 'First words', body: 'First words.' } } }, 'PUT')
    const saved = await call('set_messages', { ...guard(own.draftVersion), text: { limitMessage: 'This course is full.' },
      confirmation: { emailStepId: step.id, subject: 'Your place', message: 'We have your answers.' } })
    expect(saved).toMatchObject({ text: { closedMessage: 'See you next summer.', limitMessage: 'This course is full.' }, confirmation: { subject: 'Your place', includesAnswers: true }, problem: null })
    expect(errorCode(await door.tool('pencil.flows.set_messages', { ...guard(saved.draftVersion), idempotency_key: randomUUID(),
      confirmation: { emailStepId: flowId, subject: 'Your place', message: 'We have your answers.' } }))).toBe('invalid_arguments')

    // Whoever approves the publication sees that the form will write to the people who answer it.
    await door.adopt(heldPolicy())
    const pending = await door.tool('pencil.flows.publish', { ...guard(saved.draftVersion), targetCompletedResponses: 1, idempotency_key: randomUUID() })
    const { approvals } = await door.personJson('/agents/api/approvals')
    expect(JSON.stringify(approvals)).toContain('Emails each respondent: “Your place” to the address given in “Your email”, with a copy of answers')
    // They read the words themselves, not only that there are some.
    expect(approvals[0].summary.items).toEqual(expect.arrayContaining(['The email says: “We have your answers.”',
      'Once it is full the page says: “This course is full.”', 'Once it is closed the page says: “See you next summer.”']))
    expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
    const session = await api('/api/public/flows/places/sessions', { source: 'direct', deviceClass: 'desktop' })
    await new Promise(resolve => setTimeout(resolve, manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000))
    await api('/api/public/flows/places/responses', { sessionId: session.sessionId, sessionToken: session.sessionToken,
      loadTime: session.loadTime, idempotencyKey: randomUUID(), answers: [{ stepId: step.id, value: 'maya@example.test' }] })
    const db = await runtime.getD1Database('DB')
    await expect.poll(() => db.prepare('SELECT recipient,status,reason FROM confirmation_deliveries').first(), { timeout: 5000 })
      .toEqual({ recipient: 'maya@example.test', status: 'sent', reason: null })
    // One confirmation to the respondent and one notice to the owner.
    expect(mail.map(message => message.to).sort()).toEqual(['maya@example.test', email].sort())
    const sent = mail.find(message => message.to === 'maya@example.test')
    expect(sent).toMatchObject({ subject: 'Your place', text: expect.stringContaining('We have your answers.') })
    const { closedFlow } = await (await door.request('/api/public/flows/places', {})).json()
    expect(closedFlow.message).toBe('This course is full.')
    // Every publication shares one count. The agent can read what is taken, and whoever approves sees the places.
    const { flow } = (await door.tool('pencil.flows.read', { flowId })).result.structuredContent
    const limits = { targetCompletedResponses: 1, deadlineAt: null, counted: 1, held: 0, unconfirmed: 0 }
    expect(flow.currentLimits).toEqual(limits)
    const again = await door.tool('pencil.flows.publish', { ...guard(flow.draftVersion), targetCompletedResponses: 5, deadlineAt: '2099-01-21T18:30:00-08:00', idempotency_key: randomUUID() })
    expect(JSON.stringify(await door.personJson('/agents/api/approvals')))
      .toContain('Places: 5 in all, now 1. Every version of the form shares one count, so places already taken count.","While every place is taken it stays closed, also after this."')
    const decided = (await door.decideApproval(again)).body.approval
    expect(decided).toMatchObject({ state: 'executed' })
    expect((await door.tool('pencil.flows.read', { flowId })).result.structuredContent.flow.currentLimits).toEqual({ ...limits, targetCompletedResponses: 5, deadlineAt: '2099-01-22T02:30:00.000Z' })
    // Published again with the same closing time, nothing ends. Without it, the approver reads what does.
    const version = (await api(path + '/draft')).flow.draftVersion
    const ends = async (publish: object) => (await (await door.personRequest('/agents/api/approvals/' + (publish as typeof again).result._meta['com.runeditrun/approval'].id)).json()).approval.summary.items.filter((item: string) => item.startsWith('What ends now'))
    const without = await door.tool('pencil.flows.publish', { ...guard(version), idempotency_key: randomUUID() })
    expect(await ends(without)).toHaveLength(1)
    const same = await door.tool('pencil.flows.publish', { ...guard(version), deadlineAt: '2099-01-22T02:30:00Z', idempotency_key: randomUUID() })
    expect(await ends(same)).toEqual([])
    await door.decideApproval(same); await door.decideApproval(without)
    expect(JSON.stringify(sent)).not.toContain('X-Pencil')
    const read = await door.tool('pencil.flows.answer_mail', { flowId })
    expect(read.result.structuredContent.confirmations).toEqual({ accepted: 1, waiting: 0, failed: 0, unknown: 0, cancelled: 0 })

    // A closing time that has passed keeps the form shut. The approver reads that, and what the page will say.
    const seasonOver = await call('set_messages', { ...guard((await api(path + '/draft')).flow.draftVersion), text: { closedMessage: 'The season is over.' } })
    const shut = await door.tool('pencil.flows.publish', { ...guard(seasonOver.draftVersion), deadlineAt: '2020-01-01T00:00:00Z', idempotency_key: randomUUID() })
    const waiting = (await door.personJson('/agents/api/approvals')).approvals.find((item: { state: string }) => item.state === 'pending')
    expect(waiting.summary.items).toEqual(['Publish a form revision', expect.stringContaining('Closes on '),
      'Stays shut: the closing time has already passed, so nobody new can start, and an open form closes. Whoever has an earlier version open may still finish it while a place is free.',
      '/f/places will say: “The season is over.”. While every place is taken it says: “This course is full.”'])
    expect((await door.decideApproval(shut)).body.approval.state).toBe('executed')
    // Closed at once, before anybody visits it.
    expect((await door.tool('pencil.flows.list', {})).result.structuredContent.flows).toMatchObject([{ id: flowId, status: 'closed' }])
    // Shut since its publication, by whoever published it, and not since the day that was given.
    const [published] = (await api('/api/app/dashboard')).filter((form: { id: string }) => form.id === flowId)
    expect(published).toMatchObject({ status: 'closed', closedItselfAt: null })
    expect((await door.tool('pencil.flows.history', { flowId })).result.structuredContent.admission).toEqual({ state: 'closed', reason: 'deadline', effectiveAt: published.lastActivityAt })
    expect((await (await door.request('/api/public/flows/places', {})).json()).closedFlow.message).toBe('The season is over.')

    // Noor asked for no more email, so she hears nothing. The owner and the agent see that it was her, and why.
    await api('/api/app/distribution/contacts/import', { csv: 'name,email,unsubscribed\n,noor@example.test,yes', commit: true })
    await door.adopt(autonomousPolicy())
    const { draftVersion } = (await api(path + '/draft')).flow
    const next = await call('update_step', { ...guard(draftVersion), stepId: step.id, prompt: 'Your email address', required: true })
    await call('publish', guard(next.draftVersion))
    const second = await api('/api/public/flows/places/sessions', { source: 'direct', deviceClass: 'desktop' })
    await new Promise(resolve => setTimeout(resolve, manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000))
    const { responseId } = await api('/api/public/flows/places/responses', { sessionId: second.sessionId, sessionToken: second.sessionToken,
      loadTime: second.loadTime, idempotencyKey: randomUUID(), answers: [{ stepId: step.id, value: 'noor@example.test' }] })
    const withheld = { state: 'cancelled', reason: 'This person asked for no more email.' }
    await expect.poll(async () => (await api(`${path}/submissions/${responseId}`)).confirmation, { timeout: 5000 }).toEqual(withheld)
    const people = await door.tool('pencil.flows.sign_ups', { flowId }, { token: await accessToken(door, { scope: 'pencil.signups.read' }) })
    expect(people.result.structuredContent.items.map((item: { confirmation: object }) => item.confirmation)).toEqual([{ state: 'accepted', reason: null }, withheld])
    // One confirmation that did not go out leaves the others counted as they went.
    expect((await door.tool('pencil.flows.answer_mail', { flowId })).result.structuredContent.confirmations).toMatchObject({ accepted: 1, cancelled: 1 })
    expect(mail.map(message => message.to)).not.toContain('noor@example.test')

    // The owner lets email addresses go into the email, and nothing else. A name asked for there stays blank, so the agent
    // and whoever approves read that, with the questions by their words.
    const asked = await add((await api(path + '/draft')).flow.draftVersion, { kind: 'question', questionType: 'short_text', prompt: 'Your child?', required: false })
    const routed = await call('update_step', { ...guard(asked.draftVersion), stepId: step.id, prompt: 'Your email address', required: true, nextStepId: asked.step.id })
    const named = await call('set_messages', { ...guard(routed.draftVersion), confirmation: { emailStepId: step.id, subject: `{{${asked.step.id}}} is in`, message: `A place for {{${asked.step.id}}}. We write to {{${step.id}}}.` } })
    expect([saved.leftOut, named.leftOut]).toEqual([[], ['Your child?']])
    await door.adopt(heldPolicy())
    expect((await door.tool('pencil.flows.publish', { ...guard(named.draftVersion), idempotency_key: randomUUID() })).result.resultType).toBe('input_required')
    const blank = (await door.personJson('/agents/api/approvals')).approvals.find((item: { state: string }) => item.state === 'pending')
    expect(blank.summary.items).toEqual(expect.arrayContaining([
      'Emails each respondent: “[Your child?] is in” to the address given in “Your email address”, with a copy of answers',
      'Stays blank in that email, because the form does not send these answers: “Your child?”',
      'The email says: “A place for [Your child?]. We write to [Your email address].”']))
  } finally { await runtime.dispose() }
}, 60_000)
