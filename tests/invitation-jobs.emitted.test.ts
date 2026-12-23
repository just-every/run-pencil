import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { signedWorker } from './helpers/signed-worker'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { scoreForm } from './agent-door/follow-up-fixture.mjs'

const contacts = '/api/app/distribution/contacts'
const name = (verb: string) => 'pencil.flows.' + verb
const privateData = /@example\.test|\/i\/|\/optout\/|sessionToken|prefillProof|"answers":/i

async function fixture() {
  const mail: { to: string; text: string }[] = []
  const worker = await signedWorker(async request => {
    if (request.url !== 'https://mail.example.test/api/managed-mail/send') throw new Error('Unexpected destination')
    const message = await request.json()
    mail.push(message)
    if (message.to === 'refused@example.test') return new Response(message.to, { status: 400 })
    if (message.to === 'lost@example.test') throw new Error('Lost receipt')
    return new Response(null, { status: 202 })
  })
  const { door, api } = worker
  try {
    const form = await scoreForm(api)
    const { flowId } = form
    const read = await door.tool(name('read'), { flowId })
    const revisionId = read.result.structuredContent.flow.currentPublishedRevisionId
    const scope = { flowId, revisionId }
    const proposal = (email: string, reminder = false, reference = randomUUID()) => ({
      ...scope, recipient: { email, authorized: true, reference, reminder }, expected_revision: revisionId, idempotency_key: randomUUID(),
    })
    const invite = async (args: object, token?: string) => {
      const call = await door.tool(name('invite'), args, { token })
      expect(privateData.test(JSON.stringify(call.body))).toBe(false)
      return call
    }
    const status = async (reference: string, token?: string) => {
      const call = await door.tool(name('audience'), { ...scope, reference }, { token })
      expect(privateData.test(JSON.stringify(call.body))).toBe(false)
      return call.result?.structuredContent
    }
    const tick = async () => expect((await (await worker.runtime.getWorker()).scheduled({ scheduledTime: Date.now() })).outcome).toBe('ok')
    return { worker, api, door, form, mail, scope, proposal, invite, status, tick }
  } catch (error) { await worker.runtime.dispose(); throw error }
}

contract(['AUD-003','DIST-003','LEDG-001','RESP-005'], 'one scoped invitation joins only its released response through the signed door', async () => {
  const { worker, api, door, form, mail, scope, proposal, invite, status } = await fixture()
  try {
    const args = proposal('  Person@example.test ', true)
    const { reference } = args.recipient
    const call = await invite(args)
    expect(call.result?.structuredContent, errorCode(call)).toMatchObject({ reference, revisionId: scope.revisionId, invited: 1 })
    expect(call.decision.classes).toMatchObject([{ class: 'external', facts: { measure: 1, counterparty: 'new' } }])
    const initial = await status(reference)
    expect(initial).toEqual({ reference, revisionId: scope.revisionId, delivery: 'sent', reminder: 'pending', progress: 'unfinished' })
    expect(mail.length).toBe(1)
    expect(mail[0].to === 'person@example.test' && !mail[0].text.includes(reference)).toBe(true)
    const invitationToken = mail[0].text.match(/\/i\/([a-f0-9]+)/)![1]
    const page = await door.request('/i/' + invitationToken, { headers: { Accept: 'text/html' } })
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html.includes('data-disclosure="agent-access"')).toBe(true)
    expect(html.includes(reference) || html.includes(mail[0].to)).toBe(false)
    const base = '/api/public/flows/' + form.slug
    const session = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
    expect(session.revisionId).toBe(scope.revisionId)
    expect(Object.keys(session.flow.prefilledAnswers ?? {})).toEqual([])
    const identity = { invitationToken, sessionId: session.sessionId, sessionToken: session.sessionToken }
    const answers = [{ stepId: form.steps[0].id, value: 4 }]
    await api(base + '/sessions/save', { ...identity, email: mail[0].to, currentStepId: form.steps[1].id, answers, commandKey: randomUUID() })
    const read = (token?: string) => door.tool(name('response_context'), { ...scope, reference,
      questionIds: [form.steps[0].id] }, { token })
    expect((await read()).result.isError).toBe(true)
    expect(await status(reference)).toEqual(initial)
    expect((await door.tool(name('resume_requests'), { flowId: scope.flowId })).result.structuredContent.items).toEqual([])
    const other = proposal('other@example.test')
    const manager = () => accessToken(door, { client_id: 'rer-business', consent: randomUUID() })
    const managed = await invite(other, await manager())
    expect(managed.result?.structuredContent, errorCode(managed)).toMatchObject({ invited: 1 })
    await new Promise(resolve => setTimeout(resolve, 5100))
    const completed = await api(base + '/responses', { ...identity, loadTime: session.loadTime, idempotencyKey: randomUUID(),
      answers: [...answers, { stepId: form.steps[1].id, value: false }] })
    expect(completed.disposition).toBe('released')
    expect(await status(reference)).toMatchObject({ progress: 'completed', reminder: 'cancelled' })
    expect(await status(other.recipient.reference)).toBeUndefined()
    expect(await status(other.recipient.reference, await manager())).toMatchObject({ progress: 'unfinished', reminder: null })
    expect(await status(reference, await accessToken(door, { consent: randomUUID() }))).toBeUndefined()
    expect((await read(await accessToken(door, { scope: 'pencil.audience.read' }))).status).toBe(403)
    expect((await read(await accessToken(door, { scope: 'pencil.responses.read' }))).result.isError).toBe(true)
    const result = (await read()).result.structuredContent
    expect(result.items).toMatchObject([{ responseId: completed.responseId, answers: [{ value: 4 }], permission: 'not-granted' }])
    const [{ id }] = await api(contacts + '?q=person')
    await api(contacts + '/' + id + '/erase', { confirm: true })
    expect(await status(reference)).toBeUndefined()
    expect((await read()).result.isError).toBe(true)
    expect((await invite(proposal('PERSON@example.test'))).result.isError).toBe(true)
  } finally { await worker.runtime.dispose() }
}, 60000)

contract(['AUD-001','AUD-004','AUD-005','DIST-003'], 'new-recipient authority never overwrites, revives or duplicates a native contact', async () => {
  const { worker, api, door, scope, mail, proposal, invite, status, tick } = await fixture()
  try {
    const known = { name: 'Original', email: 'existing@example.test', fields: { tier: 'original' } }
    const original = await api(contacts, known)
    const args = proposal('existing@EXAMPLE.test')
    expect((await invite(args)).result.isError).toBe(true)
    expect(await api(contacts)).toEqual([original])
    await api(contacts + '/' + original.id + '/consent', { renewed: false, source: 'recipient' })
    expect((await invite(proposal(' EXISTING@example.test '))).result.isError).toBe(true)
    await api(contacts + '/' + original.id, { ...known, email: 'changed@example.test' }, 'PUT')
    expect((await invite(proposal(known.email))).result.isError).toBe(true)
    expect((await api(contacts))[0].optedOutAt).toBeTruthy()
    const denied = proposal('denied@example.test')
    expect((await invite(denied, await accessToken(door, { scope: 'pencil.audience.read' }))).status).toBe(403)
    expect(errorCode(await invite({ ...denied, recipient: { ...denied.recipient, authorized: false } }))).toBe('invalid_arguments')
    expect(errorCode(await invite({ ...denied, recipient: { ...denied.recipient, fields: {} } }))).toBe('invalid_arguments')
    await door.adopt({ ...autonomousPolicy(), rules: [
      { id: 'other', class: '*', do: 'autonomous' }, { id: 'stop', class: 'external', counterparty: 'new', do: 'blocked' }] })
    expect(errorCode(await invite(denied))).toBe('policy_blocked')
    // The address the person asked from stays stopped beside their new one. Nobody else was added.
    const stopped = ['changed@example.test', known.email]
    const addresses = async (): Promise<string[]> => (await api(contacts)).map((contact: { email: string }) => contact.email).sort()
    expect(await addresses()).toEqual(stopped)
    expect((await api(contacts)).every((contact: { optedOutAt: string | null }) => contact.optedOutAt)).toBe(true)
    expect(mail.length).toBe(0)
    await door.adopt(autonomousPolicy())
    const pair = [proposal(' LOST@example.test '), proposal('lost@EXAMPLE.test')]
    const calls = await Promise.all(pair.map(args => invite(args)))
    const receipts = calls.map(call => call.result?.structuredContent)
    expect(receipts.filter(Boolean)).toHaveLength(1)
    const winner = pair[receipts.findIndex(Boolean)]
    const reference = winner.recipient.reference
    expect(await status(reference)).toMatchObject({ delivery: 'unknown', reminder: null })
    await worker.restart()
    expect((await invite(winner)).result.structuredContent).toEqual(receipts.find(Boolean))
    expect(errorCode(await invite({ ...winner, recipient: { ...winner.recipient, email: known.email } }))).toBe('idempotency_conflict')
    expect((await invite(proposal('other@example.test', false, reference))).result.isError).toBe(true)
    await tick()
    expect(await status(reference)).toMatchObject({ delivery: 'unknown' })
    expect(await addresses()).toEqual([...stopped, 'lost@example.test'])
    expect(mail.length).toBe(1)
    const audit = await api('/api/app/audit?flowId=' + scope.flowId + '&limit=100')
    const launches = audit.rows.filter((row: {kind: string}) => row.kind === 'audience.launched')
    expect(launches).toHaveLength(1)
    expect(privateData.test(JSON.stringify(launches))).toBe(false)
    const refused = proposal('refused@example.test', true)
    await invite(refused)
    expect(await status(refused.recipient.reference)).toMatchObject({ delivery: 'failed', progress: 'unavailable', reminder: null })
    const activity = await api('/agents/api/audit')
    expect(activity.differs_from_policy).toBe(0)
    expect(privateData.test(JSON.stringify(activity.rows))).toBe(false)
  } finally { await worker.runtime.dispose() }
}, 60000)

contract(['AUD-006','DIST-004'], 'held invitations and their reminders check publication, sponsor and grant at use', async () => {
  const { worker, api, door, form, scope, mail, proposal, invite, tick } = await fixture()
  try {
    const clock = (offset: number) => new Date(Date.now() + offset * 3600000).toISOString().slice(11, 16)
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(-2), sendingWindowEnd: clock(2), reminderDelayHours: 0 }, 'PUT')
    await door.adopt(heldPolicy())
    const denied = await invite(proposal('rejected@example.test'))
    expect(denied.result.resultType, errorCode(denied)).toBe('input_required')
    expect((await door.decideApproval(denied, 'reject')).body.approval.state).toBe('rejected')
    const erased = await invite(proposal(' Erased@example.test '))
    await api('/api/app/privacy/erase', { identifier: 'erased@example.test', confirm: true })
    expect((await door.decideApproval(erased)).body.approval.state).toBe('rejected')
    const changed = await invite(proposal('changed@example.test'))
    const existing = await api(contacts, { name: 'New arrival', email: 'changed@example.test' })
    expect((await door.decideApproval(changed)).body.approval.state).toBe('refused')
    const args = proposal('approved@example.test', true)
    const pending = await invite(args)
    await worker.restart()
    expect(await api(contacts)).toEqual([existing])
    expect(mail.length).toBe(0)
    const approval = (await door.decideApproval(pending)).body.approval
    expect(approval.state, approval.code).toBe('executed')
    expect(privateData.test(JSON.stringify(approval.summary))).toBe(false)
    await invite(args)
    expect(mail.length).toBe(1)
    await worker.restart()
    await Promise.all([tick(), tick()])
    expect(mail.length).toBe(2)
    const stopped = await invite(proposal('stopped@example.test', true))
    expect((await door.decideApproval(stopped)).body.approval.state).toBe('executed')
    const optOut = mail.at(-1)!.text.match(/\/optout\/([a-f0-9]+)/)![1]
    await api('/api/public/optout', { token: optOut })
    await tick()
    expect(mail.length).toBe(3)
    const revoked = await invite(proposal('revoked@example.test', true))
    expect((await door.decideApproval(revoked)).body.approval.state).toBe('executed')
    const held = await invite(proposal('pending@example.test'))
    await door.adopt(heldPolicy(), { revision: door.revision, revoked: { agents: [], consents: [door.consent] } })
    expect((await door.decideApproval(held)).body.approval).toMatchObject({ state: 'refused', code: 'approval_authority_lost' })
    await tick()
    expect(mail.length).toBe(4)
    door.consent = randomUUID()
    await door.adopt(autonomousPolicy())
    const draft = await api(form.path + '/draft')
    await api(form.path + '/publish', { expectedVersion: draft.flow.draftVersion })
    expect(errorCode(await invite(proposal('old@example.test')))).toBe('revision_conflict')
    const current = (await door.tool(name('read'), { flowId: scope.flowId })).result.structuredContent.flow.currentPublishedRevisionId
    expect(current).not.toBe(scope.revisionId)
    const moved = proposal('moving@example.test', true)
    await invite({ ...moved, expected_revision: current, revisionId: current })
    const [recipient] = await api(contacts + '?q=moving')
    await api(contacts + '/' + recipient.id, { name: 'Moved', email: 'moved@example.test' }, 'PUT')
    const selection = await door.tool(name('audience'), { flowId: scope.flowId, revisionId: current, contactId: recipient.id })
    expect(selection.result.structuredContent.members[0].canRemind).toBe(false)
    await tick()
    expect(mail.length).toBe(5)
    const fresh = { ...proposal('last@example.test', true), expected_revision: current, revisionId: current }
    expect((await invite(fresh)).result.structuredContent.invited).toBe(1)
    await worker.link(2, true)
    await tick()
    expect(mail.length).toBe(6)
    expect((await invite({ ...fresh, idempotency_key: randomUUID() })).status).toBe(401)
    expect((await api(contacts)).length).toBe(6)
  } finally { await worker.runtime.dispose() }
}, 60000)

contract(['DIST-005'], 'a stop told to another tool reaches Pencil before Pencil ever wrote to that person', async () => {
  const { worker, api, door, scope, mail, proposal, invite } = await fixture()
  try {
    const stop = (args: object) => door.tool(name('stop_email'), { ...args, idempotency_key: randomUUID() })
    const stopped = await stop({ email: ' Cleo@Example.test ' })
    expect(stopped.result?.structuredContent, errorCode(stopped)).toEqual({ _notice: expect.any(String), stopped: true })
    // The owner's own list and invitation, and the agent's invitation, all leave the person alone.
    const [cleo] = await api(contacts)
    expect(cleo).toMatchObject({ email: 'cleo@example.test' })
    expect(cleo.optedOutAt).not.toBeNull()
    const preview = await api(contacts + '/import', { csv: 'name,email\nCleo,CLEO@example.test\n', updateMatches: true, commit: true })
    expect(preview.counts).toMatchObject({ added: 0, updated: 1 })
    expect((await api(contacts))[0].optedOutAt).toBe(cleo.optedOutAt)
    await api(`/api/app/flows/${scope.flowId}/distribution`, { contactIds: [cleo.id], commandKey: randomUUID() })
    expect((await invite(proposal('cleo@example.test'))).result.isError).toBe(true)
    expect(mail).toHaveLength(0)
    expect(errorCode(await stop({ email: 'cleo' }))).toBe('invalid_arguments')
    expect(errorCode(await stop({ email: 'cleo@example.test', responseId: cleo.id }))).toBe('invalid_arguments')
    // A person who decides sees whom it is about. Erasing that person clears the decision too.
    await door.adopt({ ...heldPolicy(), rules: [{ id: 'every-write', class: '*', do: 'approval', approver: ['sponsor'], wait: 'PT8H' }] })
    const held = await stop({ email: 'drew@example.test' })
    const { approval } = await api('/agents/api/approvals/' + held.result._meta['com.runeditrun/approval'].id)
    expect(approval.summary.items).toEqual(['Stop email to one person', 'No more email to drew@example.test'])
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const db = await worker.runtime.getD1Database('DB')
    const kept = () => db.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE saved LIKE '%drew@%' OR result LIKE '%drew@%'").first<{ n: number }>()
    await stop({ email: 'drew@example.test' }) // asked again and still undecided
    expect((await kept())!.n).toBeGreaterThan(0)
    await api('/api/app/privacy/erase', { identifier: 'drew@example.test', confirm: true })
    expect(await kept()).toEqual({ n: 0 })
    expect((await api(contacts)).map((row: { email: string }) => row.email)).toEqual(['cleo@example.test'])
  } finally { await worker.runtime.dispose() }
}, 60000)

contract(['AUD-006','DIST-004'], 'manager renewal preserves the job but re-pairing cannot revive old authority', async () => {
  const { worker, api, door, mail, proposal, invite, status, tick } = await fixture()
  try {
    const clock = (offset: number) => new Date(Date.now() + offset * 3600000).toISOString().slice(11, 16)
    await api('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: clock(-2), sendingWindowEnd: clock(2), reminderDelayHours: 0 }, 'PUT')
    const manager = (consent = randomUUID()) => accessToken(door, { client_id: 'rer-business', consent })
    const args = proposal('renew@example.test', true)
    const ref = args.recipient.reference
    const original = randomUUID()
    expect((await invite(args, await manager(original))).result.structuredContent.invited).toBe(1)
    await worker.link(2)
    await door.adopt(autonomousPolicy(), { revision: door.revision })
    expect(await status(ref, await manager())).toMatchObject({ reminder: 'pending' })
    const second = proposal('other@example.test', true)
    await invite(second, await manager())
    await door.adopt(autonomousPolicy(), { revision: door.revision, revoked: { agents: [], consents: [original] } })
    expect(await status(ref, await manager())).toBeUndefined()
    await tick()
    expect(mail.map(row => row.to)).toEqual(['renew@example.test','other@example.test','other@example.test'])
    await door.adopt(autonomousPolicy(), { revision: door.revision })
    expect(await status(ref, await manager())).toBeUndefined()
    const last = proposal('final@example.test', true)
    await invite(last, await manager())
    await worker.link(3, true)
    await worker.repair()
    await tick()
    expect({ deliveries: mail.length, inherited: !!await status(last.recipient.reference, await manager()) })
      .toEqual({ deliveries: 4, inherited: false })
  } finally { await worker.runtime.dispose() }
}, 60000)
