import { randomUUID } from 'node:crypto'
import { JSDOM } from 'jsdom'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { signedWorker } from './helpers/signed-worker'
import { privacyLine } from './helpers/privacy-note'

type Item = {
  responseId: string; responseVersion: string; permission: string
  answers: Array<{ questionId: string; value: unknown; labels: string[] }>
  workflow: { version: number; dueAt: string | null }
}
const name = (verb: string) => 'pencil.flows.' + verb
const scope = 'pencil.flows.read pencil.responses.read pencil.submissions.read pencil.submissions.write pencil.audience.read pencil.audience.write'

contract(['RESP-005', 'LEDG-001', 'WORK-001', 'PROG-004'], 'work a cancellation survey with one signed delegation and no score rule', async () => {
  const invites = new Map<string, string>()
  const attempts: Array<{ to: string; text: string }> = []
  const unexpected: string[] = []
  const worker = await signedWorker(async request => {
    if (request.url !== 'https://api.sendgrid.com/v3/mail/send') {
      unexpected.push(new URL(request.url).hostname)
      throw new Error('Unexpected network destination')
    }
    const mail = await request.json()
    const to = mail.personalizations[0].to[0].email
    const text = mail.content.find(part => part.type === 'text/plain').value
    const invite = text.match(/\/i\/([a-f0-9]+)/)?.[1]
    if (invite) invites.set(to, invite)
    else if (to !== 'resume@example.test') attempts.push({ to, text })
    return new Response(null, { status: 202 })
  }, 'sendgrid')
  const { api, door } = worker
  try {
    const slug = 'cancel-' + randomUUID()
    const { id: flowId } = await api('/api/app/flows', { slug, title: 'Why did you cancel?' })
    const path = '/api/app/flows/' + flowId, publicPath = '/api/public/flows/' + slug
    const draft = () => api(path + '/draft')
    for (const step of [
      { kind: 'question', questionType: 'single_choice', prompt: 'Were you paying?', required: true,
        choices: [{ value: 'free', label: 'Free' }, { value: 'paid', label: 'Paying' }] },
      { kind: 'question', questionType: 'long_text', prompt: 'Why leave?', required: false },
      { kind: 'question', questionType: 'yes_no', prompt: 'Do you want help?', required: true },
      { kind: 'question', questionType: 'consent', prompt: 'Email permission', required: false,
        questionSettings: { purpose: 'feedback_follow_up', statement: 'Email me about this feedback.' } },
      { kind: 'question', questionType: 'email', prompt: 'Alternate address', required: false },
      { kind: 'question', questionType: 'short_text', prompt: 'Other comments', required: false },
      { kind: 'completion', questionType: null, prompt: 'Thank you' },
    ]) await api(path + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step })
    const { flow, steps, choices } = await draft()
    await api(path + '/publish', { expectedVersion: flow.draftVersion })
    const page = await (await door.request('/f/' + slug)).text()
    const disclosure = new JSDOM(page).window.document.querySelector('aside details [data-disclosure="agent-access"]')
    expect(disclosure?.textContent?.trim()).toBeTruthy()
    expect(disclosure?.closest('details')?.querySelector('summary')).toBeTruthy()
    // A plain link is anonymous only when nothing asked says who answered, and says nothing of payment or invitations.
    expect(privacyLine(page)).toContain('email address')
    expect(privacyLine(page)).not.toContain('anonymous')
    expect(disclosure!.textContent).not.toMatch(/refund|test mode|invitation/)
    const lineFor = async (questionType: string, prompt: string) => {
      const slug = 'line-' + randomUUID()
      const { id } = await api('/api/app/flows', { slug, title: 'Short form' })
      const path = '/api/app/flows/' + id
      const version = async () => (await api(path + '/draft')).flow.draftVersion
      for (const step of [{ kind: 'question', questionType, prompt }, { kind: 'completion', questionType: null, prompt: 'Thank you' }])
        await api(path + '/draft/steps', { expectedVersion: await version(), step })
      await api(path + '/publish', { expectedVersion: await version() })
      return privacyLine(await (await door.request('/f/' + slug)).text())
    }
    expect(await lineFor('long_text', 'What could be better?')).toContain('anonymous')
    expect(await lineFor('short_text', 'What is your work email?')).not.toContain('anonymous')
    const clock = (offset: number) => new Date(Date.now() + offset * 3600000).toISOString().slice(11, 16)
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(-2), sendingWindowEnd: clock(2) }, 'PUT')
    const address = (i: number) => 'participant-' + i + '@example.test'
    const sessions = [], contacts = []
    for (let i = 0; i < 9; i++) {
      const { id } = await api('/api/app/distribution/contacts', { name: 'Synthetic respondent', email: address(i) })
      contacts.push(id)
      await api(path + '/distribution', { contactIds: [id], commandKey: randomUUID() })
      const invitationToken = invites.get(address(i))
      expect(Boolean(invitationToken)).toBe(true)
      sessions.push({ ...await api(publicPath + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken }), invitationToken })
    }
    const invitedPage = await (await door.request('/i/' + sessions[0].invitationToken, { headers: { Accept: 'text/html' } })).text()
    expect(privacyLine(invitedPage)).toContain('invitation')
    expect(new JSDOM(invitedPage).window.document.querySelector('[data-disclosure="agent-access"]')!.textContent).toContain('invitation')
    const start = () => api(publicPath + '/sessions', { source: 'direct', deviceClass: 'desktop' })
    const quarantined = await start()
    await start() // abandoned without an explicit save
    const makeAnswers = (i: number, reason: string) => [
      choices[Number([1, 2, 5, 6].includes(i))].id, reason, [2, 3, 5].includes(i), [0, 3, 5].includes(i),
      'withheld@example.test', 'private comment',
    ].map((value, index) => ({ stepId: steps[index].id, value }))
    const save = sessions[8]
    await api(publicPath + '/sessions/save', { sessionId: save.sessionId, sessionToken: save.sessionToken,
      invitationToken: save.invitationToken, commandKey: randomUUID(), email: 'resume@example.test',
      currentStepId: steps[4].id, answers: makeAnswers(5, 'private unfinished answer').slice(0, 4) })
    await new Promise(resolve => setTimeout(resolve, 5100))
    const submit = (session: object, answers: object[], honeypot = '') => api(publicPath + '/responses', {
      ...session, idempotencyKey: randomUUID(), answers, honeypot,
    })
    const withheld = await submit(quarantined, makeAnswers(5, 'private quarantine'), 'bot')
    expect(withheld.disposition).toBe('quarantined')
    const reasons = ['Too small', 'Moving', 'Setup', 'Missing feature', 'Seasonal', 'Sync failed', 'Price', 'Leaving']
    const ids: string[] = []
    for (const i of [4, 2, 1, 7, 5, 0, 6, 3]) {
      const receipt = await submit(sessions[i], makeAnswers(i, reasons[i]).filter((_, n) => i !== 4 || n !== 1))
      expect(receipt.disposition).toBe('released')
      ids[i] = receipt.responseId
    }
    // One request already has inbox work but no follow-up deadline.
    await api(path + '/submissions/bulk', { responses: [{ id: ids[2], version: 0 }],
      changes: { statusId: 'in-review', addTags: ['existing'], note: 'private operator note' } })
    // Fresh short-lived credentials, same actor, client, person and consent throughout.
    const call = async (verb: string, args: object, options = {}) => door.tool(name(verb), args,
      { token: await accessToken(door, { scope }), ...options })
    const read = async (verb: string, args: object, options = {}) => {
      const response = await call(verb, args, options)
      expect(response.result?.isError, verb + ' ' + errorCode(response)).toBeFalsy()
      expect(response.result?.structuredContent, verb).toBeDefined()
      return response.result.structuredContent
    }
    expect((await door.mcp('server/discover')).result.instructions).toContain(name('response_context'))
    expect((await door.mcp('tools/list')).result.tools.find(t => t.name === name('response_context'))._meta)
      .toMatchObject({ 'com.runeditrun/scope': 'pencil.responses.read', 'com.runeditrun/classes': ['sensitive'] })
    const form = (await read('list', {})).flows.find(f => f.slug === slug)
    const revisionId = form.currentPublishedRevisionId
    const publication = { flowId: form.id, revisionId }
    const report = await read('results', publication)
    const question = (prompt: string) => report.questions.find(q => q.prompt === prompt).id
    const questionIds = ['Were you paying?', 'Why leave?', 'Do you want help?', 'Email permission'].map(question)
    const query = { ...publication, questionIds, limit: 3 }
    const limited = await accessToken(door, { scope: scope.replace('pencil.responses.read ', '') })
    expect((await call('response_context', query, { token: limited })).status).toBe(403)
    expect(errorCode(await call('response_context', { ...query, questionIds: [steps[4].id] }))).toBe('NOT_FOUND')
    const answersOnly = await accessToken(door, { scope: 'pencil.responses.read' })
    expect((await read('response_context', query, { token: answersOnly })).items[0]).toMatchObject({ permission: null, workflow: null })
    expect(errorCode(await call('response_context', { ...query, responseId: withheld.responseId }))).toBe('NOT_FOUND')
    expect(errorCode(await call('response_context', { ...query, responseId: save.sessionId }))).toBe('NOT_FOUND')
    // Ordinary Business manager access rotates both token and consent on issuance.
    const manager = (scopes = scope, consent = randomUUID()) => accessToken(door, {
      scope: scopes, consent, client_id: 'rer-business', act: { sub: door.agentId, name: 'Survey manager' },
    })
    const managed = async (args: object, options = {}) =>
      read('response_context', args, { token: await manager(), ...options })
    const managedFirst = await managed(query)
    const managedMore = { ...query, after: managedFirst.next }
    const managedSecond = await managed(managedMore)
    const managedLast = await managed({ ...query, after: managedSecond.next })
    expect(managedLast.next).toBeNull()
    expect([...managedFirst.items, ...managedSecond.items, ...managedLast.items].map(item => item.responseId).sort())
      .toEqual([...ids].sort())
    expect((await call('response_context', managedMore, { token: await manager('pencil.flows.read') })).status).toBe(403)
    expect((await call('response_context', managedMore)).result.isError).toBe(true)
    const managerReport = await read('results', publication, { token: await manager('pencil.flows.read') })
    const text = managerReport.questions.find(q => q.id === questionIds[1]).summary
    const rest = await read('results', { ...publication, questionId: questionIds[1], textCursor: text.nextText },
      { token: await manager('pencil.flows.read') })
    expect([...text.texts, ...rest.questions[0].summary.texts].sort()).toEqual(reasons.filter((_, i) => i !== 4).sort())
    const first = await read('response_context', query)
    expect(first.items).toHaveLength(3)
    expect(first.next).toBeTruthy()
    const more = { ...query, after: first.next }
    for (const override of [{ consent: randomUUID() }, { client_id: randomUUID() }]) {
      expect((await call('response_context', more, { token: await accessToken(door, { scope, ...override }) })).result.isError).toBe(true)
    }
    expect((await call('response_context', { ...more, questionIds: questionIds.slice(1) })).result.isError).toBe(true)
    const second = await read('response_context', more)
    const end = await read('response_context', { ...query, after: second.next })
    expect(end.next).toBeNull()
    const rows: Item[] = [...first.items, ...second.items, ...end.items]
    expect([...managedFirst.items, ...managedSecond.items, ...managedLast.items]).toEqual(rows)
    expect(rows.map(item => item.responseId).sort()).toEqual([...ids].sort())
    expect(JSON.stringify(rows)).not.toMatch(/private|@|contactId|invitation|session|payment/i)
    const paying = rows.filter(row => row.answers[0].labels[0] === 'Paying')
    const help = (row: Item) => row.answers[2].value === true
    const permitted = (row: Item) => row.answers[3].value === true && row.permission === 'permitted'
    expect(paying).toHaveLength(4)
    expect(rows.filter(help)).toHaveLength(3)
    expect(rows.filter(permitted)).toHaveLength(3)
    const matches = paying.filter(help).filter(permitted)
    expect(matches).toHaveLength(1)
    const [eligible] = matches
    const declined = paying.filter(help).filter(item => !permitted(item))
    expect(declined).toHaveLength(1)
    expect(eligible.responseId).toBe(ids[5])
    expect(declined[0].responseId).toBe(ids[2])
    for (const item of rows) {
      const i = ids.indexOf(item.responseId)
      expect(item.answers.map(a => a.questionId)).toEqual(questionIds)
      expect(item.answers[0].value).toBe(choices[Number([1, 2, 5, 6].includes(i))].id)
      expect(item.answers[2].value).toBe([2, 3, 5].includes(i))
      expect(item.answers[3].value).toBe([0, 3, 5].includes(i))
      expect(item.permission).toBe([0, 3, 5].includes(i) ? 'permitted' : 'not-granted')
      expect(item.answers[1].value).toBe(i === 4 ? null : reasons[i])
    }
    const target = (item: Item) => ({ ...publication, responseId: item.responseId })
    const queue = await read('follow_up_queue', publication)
    expect(queue.items).toEqual([])
    const assign = (row: Item) => ({ ...target(row), version: row.workflow.version, expected_revision: row.workflow.version,
      assigneeId: queue.sponsorId, start: { responseVersion: row.responseVersion, deadlineHours: 24 }, idempotency_key: randomUUID() })
    const claim = assign(eligible)
    expect(errorCode(await call('assign_follow_up', claim, { token: limited }))).toBe('insufficient_scope')
    expect(errorCode(await call('assign_follow_up', { ...claim, start: { ...claim.start, responseVersion: '2020-01-01T00:00:00Z' },
      idempotency_key: randomUUID() }))).toBe('conflict')
    const assigned = await read('assign_follow_up', claim)
    expect(await read('assign_follow_up', claim)).toEqual(assigned)
    expect((await read('follow_up_queue', publication)).items).toMatchObject([{ responseId: eligible.responseId, nextAction: 'follow_up' }])
    expect(errorCode(await call('assign_follow_up', assign(eligible)))).toBe('revision_conflict')
    await read('assign_follow_up', assign(declined[0]))
    const existing = await api(path + '/submissions/' + declined[0].responseId)
    expect(existing.submission).toMatchObject({ statusId: 'in-review', tags: ['existing'], noteCount: 1 })
    expect(existing.notes[0].text).toBe('private operator note')
    const denied = await read('follow_up', target(declined[0]))
    expect(JSON.stringify(denied)).not.toMatch(/private|contactId|@/)
    expect(denied).toMatchObject({ permission: 'not-granted', review: null, reviewBlocker: 'not-granted', nextAction: 'close_follow_up' })
    const ready = await read('follow_up', target(eligible))
    expect(ready).toMatchObject({ nextAction: 'send_follow_up', reviewBlocker: null, review: { contactId: contacts[5] } })
    const proposal = { ...target(eligible), review: ready.review, expected_revision: ready.version, idempotency_key: randomUUID() }
    const wrongRecipient = { ...proposal, ...target(declined[0]), idempotency_key: randomUUID() }
    expect(errorCode(await call('send_follow_up', wrongRecipient))).toBe('revision_conflict')
    expect(errorCode(await call('send_follow_up', { ...wrongRecipient, expected_revision: denied.version,
      idempotency_key: randomUUID() }))).toBe('follow_up_ineligible')
    const receipt = await read('send_follow_up', proposal)
    expect(receipt).toMatchObject({ delivery: 'queued', nextAction: 'wait', reviewBlocker: 'queued' })
    const tick = async () => expect((await (await worker.runtime.getWorker()).scheduled({ scheduledTime: Date.now() })).outcome).toBe('ok')
    await worker.restart()
    await tick()
    expect(await read('send_follow_up', proposal)).toEqual(receipt)
    await tick()
    expect(attempts).toEqual([{ to: address(5), text: ready.review.body }])
    expect(attempts[0].text).not.toMatch(/Sync failed|Paying|private/)
    expect(errorCode(await call('send_follow_up', { ...proposal, idempotency_key: randomUUID() }))).toBe('revision_conflict')
    const accepted = await read('follow_up', target(eligible))
    expect(accepted).toMatchObject({ delivery: 'accepted', confirmed: false, review: null, reviewBlocker: 'accepted', nextAction: 'close_follow_up' })
    const close = { ...target(eligible), version: accepted.version, expected_revision: accepted.version, idempotency_key: randomUUID() }
    const outcome = await read('close_follow_up', close)
    expect(outcome).toMatchObject({ confirmed: false, nextAction: 'done', recordedOutcome: 'Email accepted by the mail service. Delivery unconfirmed.' })
    await worker.restart()
    expect((await call('response_context', more)).result.isError).toBe(true)
    const [closed] = (await read('follow_up_queue', { ...publication, state: 'closed' })).items
    expect(await read('follow_up', { ...publication, responseId: closed.responseId })).toEqual(outcome)
    expect((await api(path + '/submissions/' + closed.responseId)).followUp.outcome).toBe(outcome.recordedOutcome)
    expect(await read('close_follow_up', close)).toEqual(outcome)
    const nativeAudit = await api('/api/app/audit?flowId=' + flowId + '&limit=100')
    for (const kind of ['submission.follow_up_opened', 'submission.assignment_changed', 'submission.follow_up_closed']) {
      expect(nativeAudit.rows.find(row => row.kind === kind).actor.name).toContain('Agent door conformance for Synthetic owner')
    }
    expect((await read('results', publication)).followUp).toEqual({ qualifying: 2, onTime: 0, rate: 0 })
    await tick()
    expect(attempts).toHaveLength(1)
    // A second request loses permission after preparation. The original answer
    // still says yes, while the live suppression prevents any further attempt.
    const other = rows.find(row => help(row) && permitted(row) && row !== eligible)!
    await read('assign_follow_up', assign(other))
    const pending = await read('follow_up', target(other))
    const offer = { ...target(other), review: pending.review, expected_revision: pending.version, idempotency_key: randomUUID() }
    await read('send_follow_up', offer)
    await api('/api/app/distribution/contacts/' + pending.review.contactId + '/consent', { renewed: false, source: 'Synthetic opt-out' })
    await tick()
    const [suppressed] = (await read('response_context', { ...query, ...target(other) })).items
    expect(suppressed.permission).toBe('opted-out')
    expect(suppressed.answers[3].value).toBe(true)
    expect(await read('follow_up', target(other))).toMatchObject({ review: null, reviewBlocker: 'opted-out', delivery: 'cancelled' })
    expect(errorCode(await call('send_follow_up', { ...offer, expected_revision: undefined, idempotency_key: randomUUID() }))).toBe('follow_up_ineligible')
    expect(attempts).toHaveLength(1)

    // A private save and a quarantined submission both lack a usable target.
    for (const responseId of [save.sessionId, withheld.responseId]) {
      expect(errorCode(await call('assign_follow_up', { ...assign(eligible), responseId }))).toBe('NOT_FOUND')
    }
    // The agent sees that one submission waits for a person, then that it no longer does.
    const { completed } = (await read('results', { flowId })).sessions
    expect((await read('results', { flowId })).sessions.held).toBe(1)
    await api('/api/app/responses/' + withheld.responseId + '/release', {})
    expect((await read('results', { flowId })).sessions).toMatchObject({ held: 0, completed: completed + 1 })
    const [anonymous] = (await read('response_context', { ...query, responseId: withheld.responseId })).items
    expect(anonymous.permission).toBe('anonymous')
    await read('assign_follow_up', assign(anonymous))
    const anon = await read('follow_up', target(anonymous))
    expect(anon).toMatchObject({ permission: 'anonymous', review: null, reviewBlocker: 'anonymous', nextAction: 'close_follow_up' })
    expect(JSON.stringify(anon)).not.toContain('@')
    expect((await read('close_follow_up', { ...target(anonymous), version: anon.version, idempotency_key: randomUUID() })).confirmed).toBe(false)

    // Republish with the same question identity but a different prompt.
    const updated = await draft()
    const edited = await door.tool(name('update_step'), { flowId, stepId: questionIds[1], prompt: 'Why return?', required: false,
      expectedVersion: updated.flow.draftVersion, idempotency_key: randomUUID() })
    expect(edited.result.isError).toBeFalsy()
    const { revision } = await api(path + '/publish', { expectedVersion: (await draft()).flow.draftVersion })
    expect(revision.id).not.toBe(revisionId)
    expect((await read('results', { flowId, revisionId: revision.id })).questions.map(q => q.prompt)).toContain('Why return?')
    const selection = { ...query, ...target(eligible) }
    expect((await read('response_context', selection)).items[0].answers[1]).toMatchObject({ prompt: 'Why leave?', value: 'Sync failed' })
    expect(errorCode(await call('response_context', { ...selection, revisionId: revision.id }))).toBe('NOT_FOUND')
    expect(errorCode(await call('follow_up', { ...target(eligible), revisionId: revision.id }))).toBe('NOT_FOUND')

    // A sensitive read held for approval must not preserve an answer in the
    // receipt or return stale data when the caller resumes after erasure.
    await door.adopt(heldPolicy())
    const approvalConsent = randomUUID()
    const pendingRead = await call('response_context', selection, { token: await manager('pencil.responses.read', approvalConsent) })
    expect((await door.decideApproval(pendingRead)).body.approval.state).toBe('executed')
    const approvedRead = { requestState: pendingRead.result.requestState }
    expect((await managed(selection, { ...approvedRead, token: await manager('pencil.responses.read') })).items[0])
      .toMatchObject({ responseId: eligible.responseId, workflow: null, permission: null })
    // A bearer with more scopes adds nothing: the read is repeated as it was asked and approved.
    expect((await managed(selection, { ...approvedRead, token: await manager() })).items[0])
      .toMatchObject({ responseId: eligible.responseId, workflow: null, permission: null })
    await door.adopt(heldPolicy(), { revision: door.revision, revoked: { agents: [], consents: [approvalConsent] } })
    expect(errorCode(await call('response_context', selection, { ...approvedRead, token: await manager('pencil.responses.read') })))
      .toBe('approval_authority_lost')
    const held = await call('response_context', selection)
    expect(held.result.resultType).toBe('input_required')
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const resume = { requestState: held.result.requestState }
    expect((await read('response_context', selection, resume)).items[0].responseId).toBe(eligible.responseId)
    // The next bearer has its own consent and collects the approved read; another client does not.
    expect((await read('response_context', selection, { ...resume,
      token: await accessToken(door, { scope, consent: randomUUID() }) })).items[0].responseId).toBe(eligible.responseId)
    expect(errorCode(await call('response_context', selection, { ...resume,
      token: await accessToken(door, { scope, client_id: 'other' }) }))).toBe('invalid_arguments')
    const db = await worker.runtime.getD1Database('DB')
    expect((await db.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE result LIKE '%Sync failed%'").first()).n).toBe(0)
    await api('/api/app/responses/' + eligible.responseId, undefined, 'DELETE')
    expect(errorCode(await call('response_context', selection, resume))).toBe('NOT_FOUND')
    await door.adopt(autonomousPolicy())
    expect(errorCode(await call('send_follow_up', proposal))).toBe('NOT_FOUND')
    expect(errorCode(await call('follow_up', target(eligible)))).toBe('NOT_FOUND')
    expect(JSON.stringify(await read('follow_up_queue', { ...publication, state: 'all' }))).not.toContain(eligible.responseId)
    await door.adopt(autonomousPolicy(), { paused: true })
    expect(errorCode(await call('response_context', query))).toBe('agents_paused')
    // Withdrawals add up: a policy that dropped an earlier one would be refused.
    await door.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [approvalConsent, door.consent] } })
    expect((await call('response_context', query)).status).toBe(401)
    await door.adopt(autonomousPolicy())
    expect((await call('response_context', query)).status).toBe(401)
    door.consent = randomUUID()
    expect((await call('response_context', query)).status).toBe(200)
    await worker.link(2, true)
    expect((await call('response_context', query)).status).toBe(401)
    expect(attempts).toHaveLength(1)
    expect(unexpected).toEqual([])
    expect(door.points.every(point => point.ok)).toBe(true)
  } finally { await worker.runtime.dispose() }
}, 90_000)
