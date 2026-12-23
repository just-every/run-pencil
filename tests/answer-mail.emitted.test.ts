import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'
import manifest from '../seed.json'

contract(['NOTIFY-002', 'NOTIFY-003', 'FLOW-007', 'DASH-002'], 'an agent publishes without starting unwanted mail and never replaces a choice a person made', async () => {
  const mail: string[] = []
  const { door, api, email, runtime } = await signedWorker(async request => {
    mail.push((await request.json() as { to: string }).to)
    return new Response(null, { status: 202 })
  })
  try {
    const tool = (verb: string, args: object) => door.tool('pencil.flows.' + verb, args)
    const call = async (verb: string, args: object) => {
      const reply = await tool(verb, args)
      expect(errorCode(reply), verb).toBeNull()
      return reply.result.structuredContent
    }
    const guard = (flowId: string, v: number) => ({ flowId, expectedVersion: v, expected_revision: v, idempotency_key: randomUUID() })
    const form = async (slug: string) => {
      const { id: flowId } = await call('create', { title: 'Opening hours', slug, idempotency_key: randomUUID() })
      const { step, draftVersion } = await call('add_step', { ...guard(flowId, 0), step: { kind: 'question', questionType: 'short_text', prompt: 'When should we open?', required: true } })
      const end = await call('add_step', { ...guard(flowId, draftVersion), step: { kind: 'completion', questionType: null, prompt: 'Thank you' } })
      return { flowId, stepId: step.id as string, version: end.draftVersion as number }
    }
    const { flowId, stepId, version } = await form('hours')
    const mine = `/api/app/flows/${flowId}/notifications`
    const setMail = (mode: string, expected_revision: string) => tool('set_answer_mail', { flowId, mode, expected_revision, idempotency_key: randomUUID() })
    const answer = async () => {
      const session = await api('/api/public/flows/hours/sessions', { source: 'direct', deviceClass: 'desktop' })
      await new Promise(resolve => setTimeout(resolve, manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000))
      await api('/api/public/flows/hours/responses', { sessionId: session.sessionId, sessionToken: session.sessionToken,
        loadTime: session.loadTime, idempotencyKey: randomUUID(), answers: [{ stepId, value: 'Sunday' }] })
    }
    const republish = async (args: object) => {
      const { draftVersion } = (await call('read', { flowId })).flow
      const changed = await call('update_step', { ...guard(flowId, draftVersion), stepId, prompt: `When should we open? ${draftVersion}`, required: true })
      return call('publish', { ...guard(flowId, changed.draftVersion), ...args })
    }

    // An open required question is named. Answering it completes the path.
    expect(await call('preview', { flowId, answers: {} })).toMatchObject({ complete: false, reason: expect.stringContaining('When should we open?'), answerIssues: [{ stepId }] })
    expect(await call('preview', { flowId, answers: { [stepId]: 'Sunday' } })).toMatchObject({ complete: true, answerIssues: [] })

    // The first publication starts only the mail the agent asked for.
    expect((await call('publish', { ...guard(flowId, version), answerMail: 'off' })).answerMail)
      .toMatchObject({ sponsor: email, mode: 'off', others: [], alerts: [], problem: null })
    await answer()
    expect(mail).toEqual([])

    // A teammate's own setting is shown, still works and is never changed.
    const db = await runtime.getD1Database('DB'), teammate = randomUUID(), at = new Date().toISOString()
    await db.prepare(`INSERT INTO operators(id,workspace_id,email,display_name,is_setup_operator,created_at,updated_at)
      SELECT ?,workspace_id,'teammate@example.test','Teammate',0,?,? FROM flows WHERE id=?`).bind(teammate, at, at, flowId).run()
    await db.prepare("INSERT INTO notification_preferences(flow_id,operator_id,mode,updated_at) VALUES(?,?,'immediately',?)").bind(flowId, teammate, at).run()
    expect(errorCode(await setMail('immediately', 'daily'))).toBe('revision_conflict')
    expect(errorCode(await setMail('immediately', 'off'))).toBeNull()
    expect(await api(mine)).toMatchObject({ mode: 'immediately' })
    await answer()
    expect([...mail].sort()).toEqual([email, 'teammate@example.test'])

    // The person turns it off. Publishing again keeps that, even when the agent asks for mail.
    await api(mine, { mode: 'off' }, 'PUT')
    expect((await republish({ answerMail: 'immediately' })).answerMail)
      .toMatchObject({ mode: 'off', kept: expect.stringContaining('off'), others: [{ name: 'Teammate', mode: 'immediately' }] })
    expect(await api(mine)).toMatchObject({ mode: 'off' })
    expect((await call('list', {})).flows).toMatchObject([{ id: flowId, completedResponses: 0, totalCompletedResponses: 2 }])

    // A form published before anyone chose stays quiet when an agent publishes it again.
    await db.prepare('DELETE FROM notification_preferences WHERE flow_id=? AND operator_id<>?').bind(flowId, teammate).run()
    expect((await republish({})).answerMail).toMatchObject({ mode: 'off' })

    // Under a policy that holds publication, the approver sees who will be emailed and how often, and when the form closes in the company's own time.
    await door.adopt(heldPolicy())
    await api('/api/app/workspace', { timeZone: 'America/Los_Angeles', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, 'PUT')
    const next = await form('holidays')
    const pending = await tool('publish', { ...guard(next.flowId, next.version), answerMail: 'daily', deadlineAt: '2036-01-15T02:30:00.000Z', targetCompletedResponses: 8 })
    expect(pending.result?.resultType).toBe('input_required')
    const { approvals } = await door.personJson('/agents/api/approvals')
    expect(approvals[0].summary.items).toEqual(expect.arrayContaining([`New answers: ${email} gets one email a day with the number of new answers`,
      'Closes on Monday, January 14, 2036 at 6:30 PM, Los Angeles time', 'Closes after 8 completed responses']))
    expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
    expect(await api(`/api/app/flows/${next.flowId}/notifications`)).toMatchObject({ mode: 'daily' })
  } finally { await runtime.dispose() }
}, 60_000)
