import { randomUUID, webcrypto } from 'node:crypto'
import { ulid } from 'ulid'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { emittedWorker } from './helpers/emitted-worker.mjs'
import { createProtocol, errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { accessToken, autonomousPolicy, heldPolicy, seconds, signJws } from '../src/base/agent-door/conformance/crypto.mjs'
import { scoreForm } from './agent-door/follow-up-fixture.mjs'
import surface from '../agent-surface.json'

const origin = 'https://forms.example.test', email = 'owner@example.test'
const queue = 'pencil.flows.follow_up_queue'
const from = '2020-01-01T00:00:00.000Z', to = '2020-02-01T00:00:00.000Z'
const dueWindow = { from: '2019-12-31T19:00:00-05:00', to }

contract('PROG-004', 'deadline cohorts distinguish closure, confirmation and transport across assignments and revisions', async () => {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const kid = randomUUID(), installationId = randomUUID(), issuer = 'https://issuer.example.test'
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  const business = 'synthetic-pencil', sub = randomUUID()
  const bindings = {
    APP_ORIGIN: origin, SEED_ADMIN_EMAIL: email, SESSION_SECRET: randomUUID(), SETUP_TOKEN: randomUUID(),
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' } }),
    MAIL_PROVIDER: 'rer', MAIL_FROM: 'Studio <apps@relay.example.test>', MAIL_RELAY_URL: 'https://mail.example.test/api/managed-mail/send',
    MAIL_API_KEY: randomUUID(), PENCIL_LOCAL_DEVELOPMENT: 'false', SEED_SAMPLE_DATA: 'false',
  }
  let outbound = 0
  const runtime = await emittedWorker(bindings, async () => { outbound++; throw new Error('No outbound requests permitted') })
  try {
    let serial = 0
    const fetch = (url: string, init: RequestInit) => runtime.dispatchFetch(url, { ...init,
      headers: { Host: new URL(origin).host, 'CF-Connecting-IP': '192.0.2.' + ++serial, ...init.headers } })
    const boot = await fetch(origin + '/auth/bootstrap', { method: 'POST', redirect: 'manual',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bindings.SETUP_TOKEN, displayName: 'Synthetic owner' }) })
    expect(boot.status).toBe(303)
    const cookie = boot.headers.get('set-cookie')!.split(';')[0]
    const door = createProtocol({ origin, fetch, surface, business, consent: randomUUID(), agentId: randomUUID(),
      signer: { privateKey: pair.privateKey, issuer, installationId, kid }, person: { email, sub, cookie },
      points: [], seq: 0, revision: 0 })
    const api = async (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
      const response = await door.personRequest(path, { method, body: JSON.stringify(body) })
      expect(response.ok, path).toBe(true)
      return response.status === 204 ? undefined : response.json()
    }
    const link = async (rev: number, detached = false) => {
      const iat = seconds()
      await api('/api/rer/business-settings', { settings: await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
        v: 1, iss: issuer, aud: origin, sub: installationId, business, email, owner_id: sub,
        jti: randomUUID(), iat, exp: iat + 300, rev, values: {}, logo: null, team: null, ...(detached && { detached }),
      }) })
    }
    await link(1)
    await door.adopt(autonomousPolicy())
    const { path, flowId, steps } = await scoreForm(api)
    const draft = await api(path + '/draft')
    const first = draft.flow.currentPublishedRevisionId
    const { revision: { id: second } } = await api(path + '/publish', { expectedVersion: draft.flow.draftVersion })
    const db = await runtime.getD1Database('DB')
    const { workspaceId, id: owner } = await db.prepare('SELECT workspace_id AS workspaceId,id FROM operators WHERE email=?').bind(email).first()
    const reviewer = ulid()
    await db.prepare(`INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at)
      VALUES(?,?,'reviewer@example.test','Reviewer',?,?)`).bind(reviewer, workspaceId, from, from).run()

    // Seed historical facts directly. No sending, notifications or timer dispatch.
    const prior = '2019-12-31T00:00:00.000Z', late = '2020-01-01T00:00:00.001Z'
    const ids = Array.from({ length: 55 }, () => ulid()).sort()
    const states = ['accepted', 'accepted', 'unknown', 'handoff', 'cancelled', 'rejected']
    const write = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values)
    const history = ids.flatMap((id, i) => {
      const deadline = i === 52 ? to : i === 53 ? '2099-01-01T00:00:00.000Z' : from
      const closed = i < 2 ? from : i === 6 ? late : null
      const transport = i === 53 ? 'queued' : states[i] ?? null
      const source = transport ? 'invitation' : i === 54 ? 'imported' : 'direct'
      return [
        write(`INSERT INTO responses(id,workspace_id,flow_id,revision_id,session_id,session_token_hash,idempotency_key,
          state,source,released_at,completed_at,created_at,updated_at)
          VALUES(?,?,?,?,?,'synthetic',?,'released',?,?,?,?,?)`,
        id, workspaceId, flowId, i % 2 ? second : first, ulid(), ulid(), source, prior, prior, prior, prior),
        write(`INSERT INTO submission_workflows(response_id,assignee_id,version,updated_at,follow_up_metric,follow_up_score,
          due_at,closed_at,contacted_at,outcome,reply_state,reply_at,reply_reason)
          VALUES(?,?,1,?,'nps',2,?,?,?,?,?,?,?)`,
        id, i === 51 ? null : owner, closed ?? prior, deadline, closed, i === 0 ? from : null,
        closed && 'private outcome', transport, transport && prior, transport && 'private reason'),
      ]
    })
    for (let i = 0; i < history.length; i += 40) await db.batch(history.slice(i, i + 40))
    const contactId = ulid()
    const invitationHistory = [...states.keys(), 53].flatMap(i => {
      const launch = ulid(), participant = ulid(), revision = i % 2 ? second : first
      const address = 'private-' + i + '@example.test', contact = i === 0 ? contactId : ulid()
      return [
        write(`INSERT INTO distribution_contacts(id,workspace_id,email,name,created_at,updated_at)
          VALUES(?,?,?,'Synthetic',?,?)`, contact, workspaceId, address, prior, prior),
        write(`INSERT INTO invitation_launches(id,workspace_id,revision_id,command_key,policy_json,created_at)
          VALUES(?,?,?,?,'{"channel":"email"}',?)`, launch, workspaceId, revision, ulid(), prior),
        write(`INSERT INTO invitation_participants(id,launch_id,workspace_id,revision_id,contact_id,email_snapshot,
          delivery_status,response_status,completed_at,created_at) VALUES(?,?,?,?,?,?,'sent','completed',?,?)`,
        participant, launch, workspaceId, revision, contact, address, prior, prior),
        write("UPDATE responses SET participant_id=? WHERE id=?", participant, ids[i]),
      ]
    })
    await db.batch([
      ...invitationHistory,
      write('UPDATE responses SET response_context_json=? WHERE id=?',
        JSON.stringify({ identityMode: 'identified', verifiedEmail: 'private-direct@example.test' }), ids[8]),
      ...[...states.keys(), 53, 8].map(i => write(`INSERT INTO response_answers(id,response_id,step_id,value_json,created_at,updated_at)
        VALUES(?,?,?,'{"accepted":true}',?,?)`, ulid(), ids[i], steps[1].id, prior, prior)),
      write(`INSERT INTO submission_notes(id,response_id,text,author_id,created_at) VALUES(?,?,'private note',?,?)`, ulid(), ids[0], owner, prior),
    ])
    // A person can attest to late contact. Reassignment cannot credit a second contact.
    const inbox = path + '/submissions/'
    await api(inbox + ids[8] + '/outcome', { version: 1, contacted: true, outcome: 'private follow-up' })
    const reader = await accessToken(door, { scope: 'pencil.submissions.read pencil.flows.read' })
    const report = async (args = {}) => {
      const answer = await door.tool(queue, { flowId, dueWindow, ...args }, { token: reader })
      expect(errorCode(answer)).toBeNull()
      expect(JSON.stringify(answer.result)).not.toMatch(/@|private|accepted":true|contactedAt|permission|review"|score"|outcome"/i)
      return answer.result.structuredContent
    }
    expect((await door.mcp('server/discover')).result.instructions).toContain('dueWindow')
    const page = await report()
    expect(page.items).toHaveLength(50)
    expect(page.summary).toMatchObject({ fromInclusive: from, toExclusive: to, asOf: expect.any(String),
      assignmentBasis: 'current', assignment: 'all', state: 'all', revisionId: null })
    const totals = { total: 52, unassigned: 1, unresolved: 48, closedOnTime: 2, closedLate: 2,
      closedOnTimeRate: 2 / 52, confirmedOnTime: 1, confirmedLate: 1, confirmedOnTimeRate: 1 / 52,
      closedWithoutConfirmedContact: 2, acceptedWithoutConfirmation: 1,
      closedEvidence: { confirmed: 2, acceptedOnly: 1, unknown: 0, none: 1 },
      transport: { none: 46, accepted: 2, unknown: 1, handoff: 1, cancelled: 1, rejected: 1, queued: 0 } }
    expect(page.summary.all).toEqual(totals)
    expect(page.summary.due).toEqual(totals)
    const end = await report({ after: page.next })
    expect(end.next).toBeNull()
    expect([...page.items, ...end.items].map(item => item.responseId)).toEqual(ids.slice(0, 52))
    expect(end.summary.due).toEqual(totals)
    expect((await report({ state: 'closed' })).summary.all.total).toBe(4)
    expect((await report({ revisionId: second })).summary.all).toMatchObject({ total: 26, confirmedOnTime: 0 })
    const broad = await report({ dueWindow: { from, to: '2100-01-01T00:00:00Z' } })
    expect(broad.summary.all).toMatchObject({ total: 54, transport: { queued: 1 } })
    expect(broad.summary.due).toMatchObject({ total: 53, transport: { queued: 0 } })
    expect((await api(path + '/results')).followUp).toEqual({ qualifying: 27, onTime: 0, rate: 0 })
    const native = (await api(path + '/results?allRevisions=true')).followUp
    expect(native).toEqual({ qualifying: 54, onTime: 1, rate: 1 / 54 })
    expect(broad.summary.all.confirmedOnTimeRate).toBe(native.rate)
    const upcoming = await report({ dueWindow: { from: '2099-01-01T00:00:00Z', to: '2100-01-01T00:00:00Z' } })
    expect(upcoming.summary.all.total).toBe(1)
    expect(upcoming.summary.due).toMatchObject({ total: 0, confirmedOnTimeRate: null, closedOnTimeRate: null })

    const target = { flowId, revisionId: page.items[0].revisionId, responseId: page.items[0].responseId }
    expect(page.items[0].emailInvitation).toBe(true)
    expect((await door.tool('pencil.flows.follow_up', target, { token: reader })).status).toBe(403)
    expect((await door.tool('pencil.flows.follow_up', target)).result.structuredContent)
      .toMatchObject({ permission: 'permitted', confirmed: true, delivery: 'accepted', review: null })
    await api('/api/app/distribution/contacts/' + contactId + '/consent', { renewed: false, source: 'Synthetic withdrawal' })
    expect((await api(inbox + ids[0])).followUp.permission).toBe('opted-out')
    expect((await report()).summary.due).toEqual(totals)
    await api(inbox + 'bulk', { responses: [{ id: ids[0], version: 1 }, { id: ids[3], version: 1 }], changes: { assigneeId: reviewer } })
    expect(errorCode(await door.tool('pencil.flows.follow_up', target))).toBe('NOT_FOUND')
    expect((await report({ assignment: reviewer })).summary.due).toMatchObject({ total: 2, confirmedOnTime: 1, unresolved: 1 })
    expect((await report({ assignment: 'mine' })).summary.due).toMatchObject({ total: 49, confirmedOnTime: 0 })
    expect((await report({ assignment: 'assigned' })).summary.due.total).toBe(51)
    expect((await report({ assignment: 'unassigned' })).summary.due.total).toBe(1)
    expect((await report()).summary.due).toEqual(totals)

    await api(inbox + ids[2] + '/outcome', { version: 1, contacted: false, outcome: 'private review' })
    expect((await report()).summary.due.closedEvidence).toEqual({ confirmed: 2, acceptedOnly: 1, unknown: 1, none: 1 })

    const args = { flowId, dueWindow }
    const basic = await accessToken(door, { scope: 'pencil.submissions.read' })
    const legacy = (await door.tool(queue, { flowId }, { token: basic })).result.structuredContent
    expect(legacy).not.toHaveProperty('summary')
    expect(legacy.items.every(item => item.closedAt === null)).toBe(true)
    expect(errorCode(await door.tool(queue, args, { token: basic }))).toBe('insufficient_scope')
    for (const scope of ['pencil.flows.read', 'pencil.audience.read', 'pencil.submissions.write']) {
      expect((await door.tool(queue, args, { token: await accessToken(door, { scope }) })).status).toBe(403)
    }
    for (const invalid of [{ from, to: from }, { from: to, to: from }, { from: '2020-02-31T00:00:00Z', to }, { from }]) {
      expect(errorCode(await door.tool(queue, { flowId, dueWindow: invalid }))).toBe('invalid_arguments')
    }
    const other = ulid(), foreign = ulid()
    await db.batch([
      write(`INSERT INTO workspaces(id,name,time_zone,created_at,updated_at) VALUES(?,'Other','UTC',?,?)`, other, from, from),
      write(`INSERT INTO flows(id,workspace_id,slug,title,status,draft_version,last_activity_at,created_at,updated_at)
        VALUES(?,?,'elsewhere','Other form','draft',1,?,?,?)`, foreign, other, from, from, from),
    ])
    expect(errorCode(await door.tool(queue, { flowId: foreign, dueWindow }))).toBe('NOT_FOUND')

    // Approval is for the read, never for retaining rows or bypassing current grants.
    const held = heldPolicy()
    await door.adopt({ ...held, rules: [held.rules[0]] })
    const pending = await door.tool(queue, args, { token: reader })
    expect(pending.result.resultType).toBe('input_required')
    expect(pending.result.structuredContent).toBeUndefined()
    expect((await door.decideApproval(pending)).body.approval.state).toBe('executed')
    await api('/api/app/responses/' + ids[0], undefined, 'DELETE')
    const replay = async (token: string) => door.tool(queue, args, { token, requestState: pending.result.requestState })
    expect(errorCode(await replay(basic))).toBe('insufficient_scope')
    const fresh = (await replay(reader)).result.structuredContent
    expect(fresh.summary.due).toMatchObject({ total: 51, confirmedOnTime: 0, closedOnTime: 1, transport: { accepted: 1 } })
    expect(JSON.stringify(fresh)).not.toContain(ids[0])
    expect((await api(path + '/results?allRevisions=true')).followUp).toEqual({ qualifying: 53, onTime: 0, rate: 0 })

    await door.adopt({ ...autonomousPolicy(), rules: [{ id: 'block', class: '*', do: 'blocked' }] })
    expect(errorCode(await door.tool(queue, args))).toBe('policy_blocked')
    await door.adopt(autonomousPolicy(), { paused: true })
    expect(errorCode(await door.tool(queue, args))).toBe('agents_paused')
    await door.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [door.consent] } })
    expect((await door.tool(queue, args, { token: reader })).status).toBe(401)
    await door.adopt(autonomousPolicy())
    expect((await report()).summary.due.total).toBe(51)
    // Even a stale workflow row must not bring an ineligible response back into the cohort.
    await db.batch([
      write("UPDATE responses SET state='quarantined',released_at=NULL WHERE id=?", ids[9]),
      write('UPDATE responses SET is_test=1 WHERE id=?', ids[10]),
      write(`INSERT INTO response_payments(response_id,step_id,completion_step_id,provider,livemode,state,attempt,amount,
        currency,lines_json,state_changed_at,created_at,updated_at) VALUES(?,?,?,'stripe',0,'pending',1,100,'usd','[]',?,?,?)`,
      ids[11], ulid(), ulid(), prior, prior, prior),
      write("UPDATE responses SET released_at='2099-01-01T00:00:00.000Z' WHERE id=?", ids[12]),
    ])
    const retained = await report()
    expect(retained.summary.due.total).toBe(47)
    expect(retained.items.map(item => item.responseId)).toEqual(ids.slice(1, 52).filter(id => !ids.slice(9, 13).includes(id)))
    await link(2, true)
    expect((await door.tool(queue, args, { token: reader })).status).toBe(401)
    expect(door.points.every(point => point.ok)).toBe(true)
    expect(outbound).toBe(0)
  } finally { await runtime.dispose() }
}, 60_000)
