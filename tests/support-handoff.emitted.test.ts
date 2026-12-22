import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'

const older = 'pencil.flows.read pencil.responses.read pencil.submissions.read pencil.submissions.write pencil.audience.read pencil.audience.write'

contract(['PROG-004', 'LEDG-001'], 'a request handed to a help desk reaches the right address once and stays linked until it is closed', async () => {
  const mail: { to: string; text: string }[] = []
  const worker = await signedWorker(async request => { mail.push(await request.json() as { to: string; text: string }); return new Response(null, { status: 202 }) })
  try {
    const { api, door } = worker
    const db = await worker.runtime.getD1Database('DB')
    const form = async (questions: object[]) => {
      const slug = 'desk-' + randomUUID()
      const { id: flowId } = await api('/api/app/flows', { title: 'Tidewater', slug })
      const path = '/api/app/flows/' + flowId, draft = () => api(path + '/draft')
      for (const step of [...questions.map(item => ({ kind: 'question', required: false, ...item })), { kind: 'completion', questionType: null, prompt: 'Thank you' }]) {
        await api(path + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
      }
      const { steps, flow } = await draft()
      await api(path + '/publish', { expectedVersion: flow.draftVersion })
      return { flowId, path, slug, ids: steps.map((step: { id: string }) => step.id) as string[] }
    }
    const words = { questionType: 'long_text', prompt: 'What happened?' }, address = { questionType: 'email', prompt: 'Where should we write back?' }
    const consent = { questionType: 'consent', prompt: 'May we write?', questionSettings: { purpose: 'feedback_follow_up', statement: 'Please email me about this.' } }
    const contact = await form([words, address]), survey = await form([words, address, consent])

    const person = { name: 'Lena', email: 'lena@guest.example' }
    const invited = await api('/api/app/distribution/contacts', person)
    await api(survey.path + '/distribution', { contactIds: [invited.id], commandKey: randomUUID() })
    const invitationToken = mail.at(-1)!.text.match(/\/i\/([a-f0-9]+)/)![1]
    const quiet = await api('/api/app/distribution/contacts', { name: 'Omar', email: 'omar@guest.example' })
    await db.prepare('UPDATE distribution_contacts SET opted_out_at=? WHERE id=?').bind(new Date().toISOString(), quiet.id).run()

    const submit = async (target: typeof survey, answers: unknown[], token?: string) => {
      const base = '/api/public/flows/' + target.slug, extra = token ? { invitationToken: token } : {}
      const session = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', ...extra })
      await new Promise(resolve => setTimeout(resolve, 5100))
      const { responseId } = await api(base + '/responses', { ...session, ...extra, idempotencyKey: randomUUID(),
        answers: answers.flatMap((value, i) => value === undefined ? [] : [{ stepId: target.ids[i], value }]) })
      return { flowId: target.flowId, revisionId: session.revisionId as string, responseId: responseId as string }
    }
    const [asked, agreed, declined, opted, silent, guest] = await Promise.all([
      submit(contact, ['My rudder is stuck.', 'Mia@paddler.example']),
      submit(survey, ['Nobody came.', 'ravi@paddler.example', true]),
      submit(survey, ['Too cold.', 'jo@paddler.example', false]),
      submit(contact, ['Call me.', 'OMAR@guest.example']),
      submit(contact, ['No address here.']),
      submit(survey, ['The dock was closed.', undefined, true], invitationToken),
    ])
    const call = async (verb: string, args: object, scope = older) => door.tool('pencil.flows.' + verb, args, { token: await accessToken(door, { scope }) })
    const good = async (...args: Parameters<typeof call>) => {
      const answer = await call(...args)
      expect(errorCode(answer), args[0]).toBeNull()
      return answer.result.structuredContent
    }
    const lookup = 'pencil.addresses.read'
    const error = (answer: { result: { _meta: Record<string, object> } }) => answer.result._meta['com.runeditrun/error'] as { code: string; message: string; supportTicket: object }

    // No existing grant reads an address, and work must be started before one is shown.
    expect((await call('reply_address', asked)).status).toBe(403)
    expect(error(await call('reply_address', asked, lookup)).message).toContain('assign_follow_up')
    const { sponsorId } = await good('follow_up_queue', { flowId: contact.flowId })
    for (const target of [asked, agreed, declined, opted, silent, guest]) {
      const { items: [item] } = await good('response_context', { flowId: target.flowId, revisionId: target.revisionId, responseId: target.responseId,
        questionIds: [(target.flowId === contact.flowId ? contact : survey).ids[0]] })
      await good('assign_follow_up', { ...target, version: 0, expected_revision: 0, assigneeId: sponsorId, idempotency_key: randomUUID(),
        start: { responseVersion: item.responseVersion, deadlineHours: 24 } })
    }
    const route = async (target: object) => {
      const { permission, addresses } = await good('reply_address', target, lookup)
      return [permission, ...addresses.map((item: { email: string }) => item.email)]
    }
    expect(await Promise.all([asked, agreed, declined, opted, silent, guest].map(route))).toEqual([
      ['not-asked', 'Mia@paddler.example'], ['permitted', 'ravi@paddler.example'], ['not-granted'], ['opted-out'], ['no-address'], ['permitted', person.email]])

    // A held read shows the address only to the agent that asked, never to the stored decision.
    await door.adopt(heldPolicy())
    const held = await call('reply_address', asked, lookup)
    expect((await door.decideApproval(held)).body.approval.state).toBe('executed')
    const replay = await door.tool('pencil.flows.reply_address', asked, { token: await accessToken(door, { scope: lookup }), requestState: held.result.requestState })
    expect(replay.result.structuredContent.addresses).toEqual([{ prompt: 'Where should we write back?', email: 'Mia@paddler.example' }])
    expect((await db.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE saved LIKE '%paddler.example%' OR result LIKE '%paddler.example%'").first()).n).toBe(0)
    await door.adopt(autonomousPolicy())

    // Pencil could email this guest itself. Recording the ticket ends that route.
    const before = await good('follow_up', guest)
    expect(before.nextAction).toBe('send_follow_up')
    const sent = mail.length, ticket = { id: 'T-1042', url: 'https://support.example.test/t/1042' }
    const record = (version: number, reference: object) => call('record_support_ticket', { ...guest, version, expected_revision: version, ticket: reference, idempotency_key: randomUUID() })
    expect(errorCode(await record(before.version, ticket))).toBeNull()
    const linked = await good('follow_up', guest)
    expect(linked).toMatchObject({ supportTicket: ticket, review: null, reviewBlocker: 'support-ticket', nextAction: 'check_support_ticket', closedAt: null, confirmed: false })
    expect(errorCode(await call('send_follow_up', { ...guest, review: before.review, expected_revision: linked.version, idempotency_key: randomUUID() }))).toBe('follow_up_ineligible')
    expect(error(await record(linked.version, { id: 'T-1043', url: null }))).toMatchObject({ code: 'already_with_support', supportTicket: ticket })
    expect((await record(linked.version, ticket)).result.structuredContent.version).toBe(linked.version)
    expect((await good('follow_up_queue', { flowId: survey.flowId })).items.find((item: { responseId: string }) => item.responseId === guest.responseId))
      .toMatchObject({ supportTicket: ticket, nextAction: 'check_support_ticket' })
    expect((await good('reply_address', guest, lookup)).supportTicket).toEqual(ticket)

    // Closing keeps the reference and claims no contact. Erasure names the copy the desk holds.
    expect(await good('close_follow_up', { ...guest, version: linked.version, expected_revision: linked.version, idempotency_key: randomUUID() }))
      .toMatchObject({ nextAction: 'done', supportTicket: ticket, confirmed: false, recordedOutcome: 'Handled in support ticket T-1042. Contact not confirmed in Pencil.' })
    expect(await route(guest)).toEqual(['closed'])
    expect(mail).toHaveLength(sent)
    const { integrations } = await api('/api/app/privacy/lookup', { identifier: person.email })
    expect(integrations).toContainEqual(expect.objectContaining({ name: 'Support ticket T-1042', supportsDeletion: false }))
  } finally { await worker.runtime.dispose() }
}, 60_000)
