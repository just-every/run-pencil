import { randomUUID } from 'node:crypto'
import { expect, vi } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { importedRevision } from '../src/core/features/importing/effects'
import { signupInput } from './fixtures/form-import/signup'
import { signedWorker } from './helpers/signed-worker'

const read = 'pencil.flows.read', write = 'pencil.flows.write'
const zero = { views: 0, starts: 0, submissions: 0 }

contract(['DIST-017', 'RSLT-013', 'FLOW-008'], 'an agent recovers two workshop links and compares accepted traffic by publication without reading answers', async () => {
  let outbound = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2032-01-07T07:59:58.000Z')) // January 6 in Los Angeles
  const worker = await signedWorker(async () => { outbound++; throw new Error('Unexpected network request') })
  const { door, api } = worker
  try {
    const tool = async (verb: string, args: object, scope = write) =>
      door.tool('pencil.flows.' + verb, args, { token: await accessToken(door, { scope }) })
    const call = async (verb: string, args: object, scope = write) => {
      const reply = await tool(verb, args, scope)
      expect(errorCode(reply), verb).toBeNull()
      expect(reply.result.structuredContent !== undefined, verb).toBe(true)
      return reply.result.structuredContent
    }
    const listed = async (scope: string) => (await door.mcp('tools/list', {}, { token: await accessToken(door, { scope }) })).result.tools
    const available = await listed(read)
    expect(available.some((t: any) => t.name === 'pencil.flows.create_collector')).toBe(false)
    expect(available.find((t: any) => t.name === 'pencil.flows.traffic')).toMatchObject({
      annotations: { readOnlyHint: true }, _meta: { 'com.runeditrun/scope': read }, inputSchema: { required: ['flowId', 'revisionId'] } })
    expect((await listed(write)).find((t: any) => t.name === 'pencil.flows.create_collector')).toMatchObject({
      annotations: { readOnlyHint: false }, _meta: { 'com.runeditrun/scope': write, 'com.runeditrun/classes': ['live'] },
      inputSchema: { required: expect.arrayContaining(['name', 'flowId', 'revisionId', 'idempotency_key']), properties: { expected_revision: { type: 'string' } } } })

    const timeZone = 'America/Los_Angeles'
    const setZone = (timeZone: string) => api('/api/app/workspace', { timeZone, sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, 'PUT')
    await setZone(timeZone)
    const slug = 'workshop-request'
    const { id: flowId } = await call('create', { title: 'Workshop', slug, idempotency_key: randomUUID() })
    const root = '/api/app/flows/' + flowId, form = '/api/public/flows/' + slug
    const guard = (v: number) => ({ flowId, expectedVersion: v, expected_revision: v, idempotency_key: randomUUID() })
    const question = await call('add_step', { ...guard(0), step: { kind: 'question', questionType: 'short_text', prompt: 'What do you need?', required: true } })
    const stepId = question.step.id
    const end = await call('add_step', { ...guard(question.draftVersion), step: { kind: 'completion', questionType: null, prompt: 'Thank you' } })
    const revisionId = (await call('publish', { ...guard(end.draftVersion), answerMail: 'off' })).revision.id
    const draft = await api(root + '/draft')
    const selection = { flowId, revisionId, from: '2032-01-06', to: '2032-01-07' }
    const report = (options = {}) => call('traffic', { ...selection, ...options }, read)
    const named = async () => (await api(root + '/collectors')).filter((item: any) => item.systemSource === null)
    const request = (name: string) => ({ flowId, revisionId, name, expected_revision: revisionId, idempotency_key: randomUUID() })
    const posterRequest = { ...request('Workshop'), channel: 'qr' }
    expect((await tool('create_collector', posterRequest, read)).status).toBe(403)
    expect((await tool('traffic', selection, write)).status).toBe(403)
    expect(errorCode(await tool('create_collector', request('   ')))).toBe('invalid_arguments')
    expect(errorCode(await tool('traffic', { ...selection, from: '2032-02-31' }, read))).toBe('invalid_arguments')
    expect(errorCode(await tool('traffic', { ...selection, to: '2032-01-01' }, read))).toBe('VALIDATION_ERROR')
    expect(errorCode(await tool('traffic', { ...selection, revisionId: draft.revision.id }, read))).toBe('NOT_FOUND')

    const other = await call('create', { title: 'Other workshop', slug: 'other-workshop', template: 'feedback', idempotency_key: randomUUID() })
    const otherDraft = await call('read', { flowId: other.id }, read)
    const otherPublication = await call('publish', { ...guard(otherDraft.flow.draftVersion), flowId: other.id, answerMail: 'off' })
    const wrongForm = { ...request('Mismatched'), flowId: other.id, expected_revision: otherPublication.revision.id }
    expect(errorCode(await tool('create_collector', wrongForm))).toBe('revision_conflict')
    expect(errorCode(await tool('create_collector', { flowId: other.id, revisionId, name: 'Mismatched', idempotency_key: randomUUID() }))).toBe('revision_conflict')
    expect(errorCode(await tool('traffic', { ...selection, flowId: other.id }, read))).toBe('NOT_FOUND')
    expect((await api('/api/app/flows/' + other.id + '/collectors')).some((c: any) => c.systemSource === null)).toBe(false)

    // Discard the success, lose the entire Worker and recover the same native link with a new signed call.
    await call('create_collector', posterRequest)
    const [original] = await named()
    await worker.restart()
    const poster = await call('create_collector', posterRequest)
    expect(poster).toMatchObject({ flowId, revisionId, channel: 'qr', collectorId: original.id, source: 'collector:' + original.id })
    expect(poster.publicUrl === new URL(original.publicPath, door.origin).href).toBe(true)
    expect(errorCode(await tool('create_collector', { ...posterRequest, name: 'Changed' }))).toBe('idempotency_conflict')
    expect((await named()).length).toBe(1)

    // The guide deliberately has the same label. It needs a separate decision and source.
    await door.adopt(heldPolicy())
    const guideRequest = request('Workshop')
    const pending = await tool('create_collector', guideRequest)
    expect(pending.result.resultType).toBe('input_required')
    const { approvals } = await door.personJson('/agents/api/approvals')
    expect(approvals[0].summary).toMatchObject({ target: { id: flowId }, items: expect.arrayContaining([
      'Published revision: ' + revisionId, 'New collection link “Workshop” (web)']) })
    expect((await named()).length).toBe(1)
    expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
    const guide = await call('create_collector', guideRequest)
    expect(guide.source).not.toBe(poster.source)
    expect(guide.publicUrl !== poster.publicUrl).toBe(true)
    expect((await named()).length).toBe(2)
    expect(await api(root + '/draft')).toEqual(draft)
    const audit = await api('/api/app/audit?flowId=' + flowId + '&kind=collector.created')
    expect(audit.rows).toHaveLength(2)
    expect(audit.rows.every((row: any) => row.actor.name.startsWith('Agent door conformance for '))).toBe(true)
    expect(audit.rows.filter((row: any) => row.details.approvedBy)).toHaveLength(1)
    await door.adopt(autonomousPolicy())

    const empty = await report()
    expect(empty).toMatchObject({ ...selection, timeZone, startedAt: null, coverage: 'not_started', totals: zero, rows: [] })
    const bySource = (result: any, source: string) => result.sources.find((item: any) => item.source === source)
    for (const link of [poster, guide]) {
      const recovered = bySource(empty, link.source)
      expect(recovered).toMatchObject({ ...zero, name: 'Workshop', state: 'open', collectorId: link.collectorId })
      expect(recovered.publicUrl === link.publicUrl).toBe(true)
      const response = await door.request(recovered.publicUrl)
      expect(response.status).toBe(200)
      await response.body?.cancel()
    }
    const source = (link?: { publicUrl: string }) => ({ source: 'direct',
      ...(link && { collectorKey: new URL(link.publicUrl).searchParams.get('collector') }) })
    const view = (link?: { publicUrl: string }, revision = revisionId) => api(form + '/views', { revisionId: revision, ...source(link) })
    const start = (link?: { publicUrl: string }) => api(form + '/sessions', { deviceClass: 'mobile', ...source(link) })
    const answers = (value: string) => [{ stepId, value }]
    await view(poster) // view only
    const loaded = await view(guide), session = await start(guide)
    vi.setSystemTime(Date.now() + 5000) // completed after midnight, still in the January 6 start cohort
    const accepted = await api(form + '/responses', { sessionId: session.sessionId, sessionToken: session.sessionToken,
      loadTime: loaded.loadTime, idempotencyKey: randomUUID(), answers: answers('private-entry@example.test') })
    expect(accepted.disposition).toBe('released')
    await view(poster)
    const abandoned = await start(poster)
    const direct = await view(), suspect = await start()
    const held = await api(form + '/responses', { sessionId: suspect.sessionId, sessionToken: suspect.sessionToken,
      loadTime: direct.loadTime, idempotencyKey: randomUUID(), answers: answers('private-exclusion'), honeypot: 'filled' })
    expect(held.disposition).toBe('quarantined')
    const test = await call('record_test_response', { flowId, revisionId, expected_revision: revisionId,
      idempotency_key: randomUUID(), answers: answers('private-test') })
    expect(test.test).toBe(true)

    const result = await report()
    const native = await api(root + '/traffic?' + new URLSearchParams({ revisionId, from: selection.from, to: selection.to }))
    expect(result).toMatchObject({ ...selection, ...native, coverage: 'partial', totals: { views: 4, starts: 3, submissions: 1 } })
    expect(result.rows).toEqual(native.rows)
    expect(bySource(result, poster.source)).toMatchObject({ views: 2, starts: 1, submissions: 0 })
    expect(bySource(result, guide.source)).toMatchObject({ views: 1, starts: 1, submissions: 1 })
    expect(bySource(result, 'direct')).toMatchObject({ views: 1, starts: 1, submissions: 0 })
    expect(bySource(result, 'embed')).toMatchObject(zero)
    const firstDay = await report({ to: selection.from })
    expect(bySource(firstDay, poster.source)).toMatchObject({ views: 1, starts: 0, submissions: 0 })
    expect(firstDay.totals).toEqual({ views: 2, starts: 1, submissions: 1 })
    expect((await report({ from: selection.to })).totals).toEqual({ views: 2, starts: 2, submissions: 0 })
    const wire = JSON.stringify(result)
    expect(/private-|@|answers|responseId|sessionId|sessionToken|loadTime|publicKey|clientAddress|retained|released|idempotency/i.test(wire)).toBe(false)
    for (const value of [session.sessionId, session.sessionToken, abandoned.sessionId, accepted.responseId, held.responseId, test.responseId]) {
      expect(wire.includes(value)).toBe(false)
    }
    expect(await report()).toEqual(result)
    // The tracking instant is January 7 in UTC. The January 6 rows must still be visible as recorded.
    await setZone('UTC')
    const rezoned = await report({ to: selection.from })
    expect(rezoned.timeZone).toBe('UTC')
    expect(rezoned.rows).toEqual(firstDay.rows)
    expect(rezoned.coverage).toBe('partial')
    await setZone(timeZone)

    // A person replaces the publication while another proposal waits. The old links follow it, the counts do not.
    await door.adopt(heldPolicy())
    const stale = await tool('create_collector', request('Late link'))
    expect(stale.result.resultType).toBe('input_required')
    const changed = await api(root + '/draft', { expectedVersion: draft.flow.draftVersion, stepId, prompt: 'What would you like?', required: true }, 'PUT')
    const next = (await api(root + '/publish', { expectedVersion: changed.draftVersion })).revision.id
    expect(next).not.toBe(revisionId)
    expect((await door.decideApproval(stale)).body.approval.code).toBe('revision_conflict')
    await door.adopt(autonomousPolicy())
    expect(errorCode(await tool('create_collector', { ...request('Late'), expected_revision: next }))).toBe('revision_conflict')
    expect(errorCode(await tool('create_collector', { ...posterRequest, revisionId: next, expected_revision: next }))).toBe('idempotency_conflict')
    expect((await call('create_collector', posterRequest)).source).toBe(poster.source)
    expect((await named()).length).toBe(2)
    await view(guide, next)
    expect((await report({ revisionId: next })).totals).toEqual({ views: 1, starts: 0, submissions: 0 })
    expect(await report()).toEqual(result)
    await api(root + '/collectors/' + poster.collectorId + '/close', {})
    expect((await call('create_collector', posterRequest)).source).toBe(poster.source)
    expect(bySource(await report(), poster.source)).toMatchObject({ state: 'closed', views: 2 })
    const blocked = await door.request(form + '/sessions', { method: 'POST', headers: { Origin: door.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceClass: 'mobile', ...source(poster) }) })
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ error: 'COLLECTOR_CLOSED' })
    await api(root + '/close', {})
    expect(errorCode(await tool('create_collector', { ...request('Closed'), revisionId: next, expected_revision: next }))).toBe('FLOW_CLOSED')
    expect((await named()).length).toBe(2)

    // A link with only views can be deleted. Keep its source, without inventing a link or moving its views to direct.
    const otherLinks = '/api/app/flows/' + other.id + '/collectors'
    const removed = await api(otherLinks, { name: 'Workshop', channel: 'web' })
    await api('/api/public/flows/other-workshop/views', { revisionId: otherPublication.revision.id,
      ...source({ publicUrl: new URL(removed.publicPath, door.origin).href }) })
    await api(otherLinks + '/' + removed.id, {}, 'DELETE')
    const retained = await report({ flowId: other.id, revisionId: otherPublication.revision.id })
    expect(bySource(retained, 'collector:' + removed.id)).toMatchObject({ views: 1, starts: 0, submissions: 0, publicUrl: null, state: null })
    expect(bySource(retained, 'direct')).toMatchObject(zero)
    expect((await report()).totals).toEqual(result.totals)

    // Private import history is stored as a revision, but it was never published for collection.
    const review = await api('/api/app/imports/review', signupInput)
    let job = await api('/api/app/imports/commit', { ...signupInput, columns: review.columns, plannedAt: review.plannedAt,
      fingerprint: review.fingerprint, acknowledged: true })
    for (let i = 0; job.state !== 'completed' && i < 10; i++) job = await api('/api/app/imports/' + job.id + '/resume', {})
    expect(job.state).toBe('completed')
    const imported = { flowId: review.flowId, revisionId: importedRevision(review.flowId) }
    expect((await api('/api/app/flows/' + imported.flowId + '/traffic?revisionId=' + imported.revisionId)).totals).toEqual(zero)
    expect(errorCode(await tool('traffic', imported, read))).toBe('NOT_FOUND')
    expect(errorCode(await tool('create_collector', { ...request('Private'), ...imported, expected_revision: imported.revisionId }))).toBe('revision_conflict')

    vi.setSystemTime(new Date('2032-01-09T20:00:00Z'))
    await door.adopt(autonomousPolicy())
    const oneDay = (date: string) => report({ from: date, to: date })
    expect(await oneDay('2032-01-05')).toMatchObject({ coverage: 'before_tracking', rows: [], totals: zero })
    expect(await oneDay('2032-01-08')).toMatchObject({ coverage: 'tracked', rows: [], totals: zero })
    expect(await oneDay('2032-01-10')).toMatchObject({ coverage: 'future', rows: [], totals: zero })
    expect(outbound).toBe(0)
    expect(door.points.every(point => point.ok)).toBe(true)
  } finally {
    vi.useRealTimers()
    await worker.runtime.dispose()
  }
}, 60_000)
