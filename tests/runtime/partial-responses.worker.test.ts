import { applyD1Migrations, createScheduledController, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import { contract } from '../../src/test/contract'
import worker from '../../src/core/app/worker'
import type { BuilderDraft, PublicFlow } from '../../src/core/app/api'
import { httpExport } from '../helpers/report-download'
import { ai, analysisHttp } from './analysis-fixture'
import { matureLoad } from './load-time-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

const day = 86_400_000
const tick = (at: number) => worker.scheduled(createScheduledController({ scheduledTime: at, cron: '15 * * * *' }), env)

async function json<T>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
}

contract(['PART-001', 'RESP-010', 'GOV-003', 'GOV-006'], 'only an opted-in revision exposes completed steps in Partial, and expiry, completion and privacy erasure remove them', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const now = Date.now()
    const owner = await analysisHttp()
    const stranger = await analysisHttp()
    await env.DB.prepare('UPDATE oa_sessions SET expires_at=?').bind(now + 100 * day).run()

    async function makeForm(suffix: string, optedIn: boolean) {
      const slug = `partial-${suffix}-${owner.slug}`
      const { id } = await json<{ id: string }>(await owner.call('/api/app/flows', { title: `Partial ${suffix}`, slug }), 201)
      const path = `/api/app/flows/${id}`, publicPath = `/api/public/flows/${slug}`
      const draft = async () => json<BuilderDraft>(await owner.call(`${path}/draft`))
      for (let i = 1; i <= 6; i++) {
        await json(await owner.call(`${path}/draft/steps`, { expectedVersion: (await draft()).flow.draftVersion,
          step: { kind: 'question', questionType: i === 1 ? 'long_text' : 'short_text', prompt: `Question ${i}`, required: true } }), 201)
      }
      await json(await owner.call(`${path}/draft/steps`, { expectedVersion: (await draft()).flow.draftVersion,
        step: { kind: 'completion', questionType: null, prompt: 'Thanks' } }), 201)
      if (optedIn) {
        const current = await draft()
        await json(await owner.call(`${path}/draft/settings`, { settings: { ...current.formSettings, partialResponses: true },
          expectedVersion: current.flow.draftVersion }, 'PUT'))
      }
      await json(await owner.call(`${path}/publish`, { expectedVersion: (await draft()).flow.draftVersion, targetCompletedResponses: 1 }), 201)
      const publicFlow = await json<PublicFlow>(await owner.call(publicPath))
      expect(publicFlow.formSettings?.partialResponses === true).toBe(optedIn)
      const questions = publicFlow.steps.filter(step => step.kind === 'question')
      expect(questions).toHaveLength(6)
      const start = async () => json<{ sessionId: string; sessionToken: string; loadTime: string; revisionId: string }>(
        await owner.call(`${publicPath}/sessions`, { deviceClass: 'desktop' }), 201)
      const abandon = async (prefix: string) => {
        const session = await start()
        const answers = questions.map(({ id: stepId }, index) => ({ stepId, value: `${prefix} ${index + 1}` }))
        const advance = (stepId: string, submitted?: typeof answers) => owner.call(`${publicPath}/sessions/advance`, {
          sessionId: session.sessionId, sessionToken: session.sessionToken, stepId, ...(submitted ? { partial: { answers: submitted } } : {}),
        })
        if (optedIn) {
          const invalid = await advance(questions[1].id, [answers[0], answers[3]])
          expect(invalid.status).toBe(400)
        } else {
          expect((await advance(questions[1].id, [answers[0]])).status).toBe(400)
        }
        for (let i = 0; i < 3; i++) {
          const response = await advance(questions[i + 1].id, optedIn ? answers.slice(0, i + 1) : undefined)
          expect(response.status, await response.text()).toBe(204)
        }
        return { session, answers, advance }
      }
      return { id, path, publicPath, publicFlow, questions, start, abandon }
    }

    const on = await makeForm('on', true)
    const off = await makeForm('off', false)
    const captured = await on.abandon('Left before submitting')
    const uncaptured = await off.abandon('Kept in browser')
    const list = async (form: typeof on) => json<{ items: Array<{ id: string; lastStepId: string; lastStep: string }> }>(
      await owner.call(`${form.path}/partials`))
    const openPartial = `${on.path}/partials/${captured.session.sessionId}`
    expect((await list(on)).items).toEqual([expect.objectContaining({
      id: captured.session.sessionId, lastStepId: on.questions[3].id, lastStep: 'Question 4',
    })])
    expect((await list(off)).items).toEqual([])
    expect(await env.DB.prepare('SELECT session_id FROM partial_responses WHERE session_id=?').bind(uncaptured.session.sessionId).first()).toBeNull()
    const partial = await json<{ state: string; answers: Array<{ stepId: string; value: unknown }> }>(await owner.call(openPartial))
    expect(partial.state).toBe('partial')
    expect(partial.answers.map(({ stepId, value }) => ({ stepId, value }))).toEqual(captured.answers.slice(0, 3))
    const explicit = await owner.call(`${openPartial}?download=true`)
    expect(explicit.headers.get('Content-Disposition')).toMatch(/attachment/)
    expect(await json(explicit)).toEqual(partial)
    expect((await owner.call(`${off.path}/partials/${captured.session.sessionId}`)).status).toBe(404)
    expect((await stranger.call(openPartial)).status).toBe(404)
    expect((await stranger.call(openPartial, undefined, 'DELETE')).status).toBe(404)
    expect((await stranger.call(`${on.path}/partials`)).status).toBe(404)
    expect((await SELF.fetch(`http://localhost${openPartial}`, { headers: { Host: 'localhost' } })).status).toBe(401)

    for (const form of [on, off]) {
      expect(await json(await owner.call(`${form.path}/results`))).toMatchObject({ starts: 1, completedResponses: 0 })
      expect(await json(await owner.call(`${form.path}/ledger`))).toMatchObject({ total: 0, responses: [] })
      expect(await httpExport(owner.call, `${form.path}/responses/export`)).toMatchObject({ responses: [] })
    }
    const csv = await json<{ token: string }>(await owner.call(`${on.path}/responses/export/start?format=csv`))
    const csvResponse = await owner.call(`${on.path}/responses/export?token=${encodeURIComponent(csv.token)}`)
    expect(csvResponse.status).toBe(200)
    const csvText = await csvResponse.text()
    expect(csvText).toContain('response_id')
    expect(csvText).not.toContain('Left before submitting')
    await ai.reset()
    const analysisInput = { flowId: on.id, revisionId: on.publicFlow.revision.id }
    const analysis = await json(await owner.call('/api/app/analysis', analysisInput), 400)
    expect(analysis).toMatchObject({ message: 'This revision has no completed responses to analyse.' })
    expect(await ai.requests()).toEqual([])
    const backup = await json<{ payload: { tables: Array<{ name: string; rows: unknown[] }> } }>(
      await owner.call('/api/app/backup/export', {}))
    const archived = backup.payload.tables.find(table => table.name === 'partial_response_answers')
    expect(JSON.stringify(archived?.rows)).toContain('Left before submitting 3')
    expect(JSON.stringify(archived?.rows)).not.toContain('Kept in browser')

    const erased = await on.abandon('erasure@example.test')
    const email = 'partial-identifier@example.test'
    erased.answers[2].value = email
    expect((await erased.advance(on.questions[3].id, erased.answers.slice(0, 3))).status).toBe(204)
    const privacy = await json<{ partials: unknown[] }>(await owner.call('/api/app/privacy/export', { identifier: email }))
    expect(privacy.partials).toEqual([expect.objectContaining({ sessionId: erased.session.sessionId,
      answers: expect.arrayContaining([{ stepId: on.questions[2].id, value: email }]) })])
    expect(await json(await owner.call('/api/app/privacy/erase', { identifier: email, confirm: true }))).toMatchObject({ completed: true, counts: { partials: 1 } })
    expect((await owner.call(`${on.path}/partials/${erased.session.sessionId}`)).status).toBe(404)
    expect((await erased.advance(on.questions[3].id, erased.answers.slice(0, 3))).status).toBe(400)

    const removed = await on.abandon('Manually deleted')
    const removePath = `${on.path}/partials/${removed.session.sessionId}`
    expect((await owner.call(removePath, undefined, 'DELETE')).status).toBe(204)
    expect((await owner.call(removePath)).status).toBe(404)
    expect((await removed.advance(on.questions[4].id, removed.answers.slice(0, 4))).status).toBe(204)
    expect((await owner.call(removePath)).status).toBe(404)
    expect(await env.DB.prepare("SELECT actor_operator_id AS actor,subject_id AS flow FROM audit_entries WHERE kind='partial.erased' AND workspace_id=?")
      .bind(owner.workspaceId).first()).toEqual({ actor: owner.operatorId, flow: on.id })

    const invited = await makeForm('invited', true)
    const contacts = await Promise.all(['first', 'second'].map(name => owner.services.distribution.contacts.save(owner.workspaceId, {
      name, email: `${name}@example.test`,
    }) as Promise<{ id: string }>))
    const launch = await owner.services.distribution.launches.launch({ workspaceId: owner.workspaceId,
      flowId: invited.id, operatorId: owner.operatorId, contactIds: contacts.map(({ id }) => id), commandKey: crypto.randomUUID() })
    const invitations = await Promise.all(contacts.map(({ id }) => env.DB.prepare(
      'SELECT token FROM invitation_participants WHERE launch_id=? AND contact_id=?',
    ).bind(launch.id, id).first<{ token: string }>()))
    const invitationToken = invitations[0]!.token
    const credentials = await json<{ sessionId: string; sessionToken: string }>(await owner.call(`${invited.publicPath}/sessions`, {
      invitationToken, deviceClass: 'desktop',
    }), 201)
    const invitedAnswers = [{ stepId: invited.questions[0].id, value: 'Kept with the first invitation' }]
    const advanceInvited = (token: string) => owner.call(`${invited.publicPath}/sessions/advance`, {
      ...credentials, stepId: invited.questions[1].id, partial: { answers: invitedAnswers, invitationToken: token },
    })
    expect((await advanceInvited(invitations[1]!.token)).status).toBe(400)
    expect((await list(invited)).items).toEqual([])
    expect((await advanceInvited(invitationToken)).status).toBe(204)
    expect((await list(invited)).items).toHaveLength(1)
    await owner.services.distribution.contacts.erase(owner.workspaceId, contacts[0].id, owner.operatorId)
    expect((await list(invited)).items).toEqual([])

    const held = await makeForm('held', true)
    const heldCapture = await held.abandon('Held for notice')
    const retention = `${held.path}/retention`
    await json(await owner.call(retention, { days: 30, legalHold: true, version: 0, confirmAutomaticDeletion: false }, 'PUT'))

    const short = await makeForm('short', true)
    const shortCapture = await short.abandon('Short retention')
    const shortPolicy = `${short.path}/retention`
    const notice = await json(await owner.call(shortPolicy, { days: 1, legalHold: false, version: 0, confirmAutomaticDeletion: true }, 'PUT'))
    expect(notice).toMatchObject({ notices: { partials: 1, earliestDeletion: new Date(now + 7 * day).toISOString() } })

    // A partial never reserves the only completion slot, and a final
    // submission removes the snapshot in the same transaction.
    const finished = await on.abandon('Finishes the form')
    await matureLoad(finished.session)
    await json(await owner.call(`${on.publicPath}/responses`, { ...finished.session,
      idempotencyKey: crypto.randomUUID(), answers: finished.answers }), 201)
    expect((await list(on)).items.map(({ id }) => id)).toEqual([captured.session.sessionId])
    expect(await json(await owner.call(`${on.path}/results`))).toMatchObject({ completedResponses: 1 })
    const exported = await httpExport(owner.call, `${on.path}/responses/export`)
    expect(exported.responses).toHaveLength(1)
    expect(JSON.stringify(exported)).not.toContain('Left before submitting')
    expect(await json(await owner.call('/api/app/analysis', analysisInput), 201))
      .toMatchObject({ state: 'insufficient_evidence', evidenceCount: 1 })
    expect(await ai.requests()).toEqual([])

    vi.setSystemTime(now + 7 * day - 1)
    await tick(Date.now())
    expect((await list(short)).items).toHaveLength(1)
    vi.setSystemTime(now + 7 * day)
    await tick(Date.now())
    expect((await list(short)).items).toEqual([])
    const pastDeletion = await shortCapture.advance(short.questions[4].id, shortCapture.answers.slice(0, 4))
    expect(pastDeletion.status, await pastDeletion.text()).toBe(204)
    expect((await list(short)).items).toEqual([])

    vi.setSystemTime(now + 31 * day)
    await tick(Date.now())
    expect((await list(on)).items).toEqual([])
    expect((await owner.call(openPartial)).status).toBe(404)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM partial_response_answers WHERE session_id=?').bind(captured.session.sessionId).first()).toEqual({ count: 0 })
    expect(await env.DB.prepare("SELECT details_json AS details FROM audit_entries WHERE kind='retention.partial-erased' AND subject_id=?")
      .bind(on.id).first()).toEqual({ details: '{"count":1}' })
    expect((await list(held)).items).toHaveLength(1)
    const released = await json(await owner.call(retention, { days: 30, legalHold: false, version: 1, confirmAutomaticDeletion: true }, 'PUT'))
    expect(released).toMatchObject({ notices: { partials: 1, earliestDeletion: new Date(now + 38 * day).toISOString() } })
    vi.setSystemTime(now + 38 * day - 1)
    await tick(Date.now())
    expect((await list(held)).items).toHaveLength(1)
    vi.setSystemTime(now + 38 * day)
    await tick(Date.now())
    expect((await list(held)).items).toEqual([])
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM partial_response_answers WHERE session_id=?').bind(heldCapture.session.sessionId).first()).toEqual({ count: 0 })
  } finally {
    vi.useRealTimers()
  }
})
