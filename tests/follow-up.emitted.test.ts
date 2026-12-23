import { randomUUID, webcrypto } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { openFromBusiness } from './helpers/business-open.mjs'
import { emittedWorker } from './helpers/emitted-worker.mjs'
import { createProtocol, errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { accessToken, autonomousPolicy, heldPolicy, seconds, signJws } from '../src/base/agent-door/conformance/crypto.mjs'
import { simpleJson, simpleCsv } from './fixtures/form-import/fixture'
import { scoreForm } from './agent-door/follow-up-fixture.mjs'
import surface from '../agent-surface.json'

const origin = 'https://forms.example.test'
const relay = 'https://mail.example.test/api/managed-mail/send'
const email = 'owner@example.test'
const flowName = (verb: string) => 'pencil.flows.' + verb

contract('PROG-004', 'one consented follow-up follows external policy from request through dispatch and restart', async () => {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const kid = randomUUID(), installationId = randomUUID(), issuer = 'https://issuer.example.test'
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  const business = 'synthetic-pencil', sub = randomUUID()
  const bindings = {
    APP_ORIGIN: origin, SEED_ADMIN_EMAIL: email, SESSION_SECRET: randomUUID(), SETUP_TOKEN: randomUUID(),
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' } }),
    MAIL_PROVIDER: 'rer', MAIL_FROM: 'Studio <apps@relay.example.test>', MAIL_RELAY_URL: relay,
    MAIL_API_KEY: randomUUID(), PENCIL_LOCAL_DEVELOPMENT: 'false', SEED_SAMPLE_DATA: 'false',
  }
  const messages: Array<{ to: string; text: string; subject: string }> = []
  const edits = new Map<string, string>()
  let loseReply = false
  const outbound = async (request: Request) => {
    const mail = await request.json()
    if (request.url !== relay && request.url !== 'https://api.sendgrid.com/v3/mail/send') throw new Error('Unexpected network destination')
    const message = request.url === relay ? mail : { subject: mail.subject,
      to: mail.personalizations[0].to[0].email, text: mail.content.find(part => part.type === 'text/plain').value }
    const edit = message.text.match(/[?&]edit=([a-f0-9]{64})/)?.[1]
    if (edit) edits.set(message.to, edit)
    else if (message.to !== email) messages.push(message)
    if (message.to === 'rejected@example.test' && !message.text.includes('/i/') && !edit) return new Response(null, { status: 400 })
    if (loseReply) throw new Error('Simulated connection loss after submission')
    return new Response(null, { status: 202 })
  }
  let runtime = await emittedWorker({ ...bindings, MAIL_PROVIDER: 'sendgrid' }, outbound)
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
      const init = { method, body: JSON.stringify(body) }
      const response = path.startsWith('/api/public/')
        ? await door.request(path, { ...init, headers: { Origin: origin, 'Content-Type': 'application/json' } })
        : await door.personRequest(path, init)
      expect(response.status, path.split('/').slice(0, 4).join('/')).toBeLessThan(300)
      return response.status === 204 ? undefined : response.json()
    }
    const iat = seconds()
    await api('/api/rer/business-settings', { settings: await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
      v: 1, iss: issuer, aud: origin, sub: installationId, business, email, owner_id: sub,
      jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null,
    }) })
    await door.adopt(autonomousPolicy())
    door.person.cookie = await openFromBusiness({ database: name => runtime.getD1Database(name), origin, fetch, signer: door.signer, ownerId: sub })
    const { path, flowId, slug, steps } = await scoreForm(api, { editable: true })
    // Private history in the same workspace must not break discovery of live work.
    const input = { definition: simpleJson, csv: simpleCsv }
    const { columns, plannedAt, fingerprint, flowId: history } = await api('/api/app/imports/review', input)
    let job = await api('/api/app/imports/commit', { ...input, columns, plannedAt, fingerprint, acknowledged: true })
    while (job.state !== 'completed') job = await api('/api/app/imports/' + job.id + '/resume', {})
    const listing = await door.tool(flowName('list'), {})
    expect(listing.result.isError, errorCode(listing)).toBeFalsy()
    const forms = listing.result.structuredContent.flows
    expect(forms).toContainEqual(expect.objectContaining({ id: history, currentPublishedRevisionId: null }))
    expect((await door.tool(flowName('read'), { flowId: history })).result.structuredContent.flow.status).toBe('draft')
    const historical = (await door.tool(flowName('results'), { flowId: history })).result.structuredContent
    expect(historical.questions).toContainEqual(expect.objectContaining({ importedAnswered: 1, summary: { texts: ['Hello'], nextText: null } }))
    // The imported form can go live like any other. Its history stays on its own publication, marked as imported.
    expect(errorCode(await door.tool(flowName('publish'), { flowId: history, expectedVersion: 7, idempotency_key: randomUUID() }))).not.toBeNull()
    expect(errorCode(await door.tool(flowName('publish'), { flowId: history, expectedVersion: 0, idempotency_key: randomUUID() }))).toBeNull()
    const live = (await door.tool(flowName('read'), { flowId: history })).result.structuredContent.flow.currentPublishedRevisionId
    const split = (await door.tool(flowName('results'), { flowId: history })).result.structuredContent.questions
    expect(split.filter((question: { revisionId: string }) => question.revisionId === live).every((question: { answered: number }) => question.answered === 0)).toBe(true)
    expect(split.filter((question: { revisionId: string }) => question.revisionId !== live)).toContainEqual(expect.objectContaining({ answered: 1, importedAnswered: 1 }))
    const published = forms.find((flow: { slug: string }) => flow.slug === slug).currentPublishedRevisionId
    expect((await door.tool(flowName('read'), { flowId })).result.structuredContent.flow.currentPublishedRevisionId).toBe(published)
    const rule = (await door.tool(flowName('follow_up_queue'), { flowId })).result.structuredContent
    expect(rule.followUpRule).toBeNull()
    const update = { flowId, expectedRule: rule.followUpRule, idempotency_key: randomUUID(),
      rule: { metric: 'nps', threshold: 6, deadlineHours: 24, assigneeId: rule.sponsorId } }
    expect((await door.tool(flowName('set_follow_up_rule'), update)).result.structuredContent.followUpRule).toEqual(update.rule)
    expect((await api(path + '/submissions/options')).followUpRule).toEqual(update.rule)
    expect((await door.tool(flowName('set_follow_up_rule'), { ...update, rule: null, idempotency_key: randomUUID() })).result.isError).toBe(true)
    await door.adopt(heldPolicy())
    const publicPath = '/api/public/flows/' + slug
    const cases = ['reader', 'withdrawn', 'lost', 'expired', 'paused', 'stopped', 'handoff', 'declined', 'changed', 'late',
      'autonomous', 'edited', 'rejected', 'revoked', 'disabled', 'review', 'limit', 'excess', 'revised', 'unassigned', 'cancel']
    const records = new Map()
    for (const name of cases) {
      const address = name + '@example.test'
      const { id: contactId } = await api('/api/app/distribution/contacts', { name: 'Synthetic recipient', email: address })
      if (name === 'reader') {
        const selection = await door.tool(flowName('audience'), { flowId, revisionId: published, contactId })
        const member = selection.result.structuredContent.members[0]
        const invitation = await door.tool(flowName('invite'), { flowId, revisionId: published, contactId,
          expected_revision: published, contactVersion: member.contactVersion, idempotency_key: randomUUID() })
        expect((await door.decideApproval(invitation)).body.approval.state).toBe('executed')
      } else await api(path + '/distribution', { contactIds: [contactId], commandKey: randomUUID() })
      const invitation = messages.find(item => item.to === address)!
      const invitationToken = invitation.text.match(/\/i\/([a-f0-9]+)/)![1]
      const optOut = invitation.text.match(/\/optout\/([a-f0-9]+)/)![1]
      const session = await api(publicPath + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
      records.set(name, { session, contactId, invitationToken, optOut })
    }
    // Exercise the real public minimum-load-time rule.
    await new Promise(resolve => setTimeout(resolve, 5100))
    for (const [name, record] of records) {
      const { session, invitationToken } = record
      const result = await api(publicPath + '/responses', { ...session, invitationToken,
        idempotencyKey: randomUUID(), answers: [2, name !== 'declined'].map((value, i) => ({ stepId: steps[i].id, value })) })
      expect(result.disposition).toBe('released')
      record.target = { flowId, revisionId: session.revisionId, responseId: result.responseId }
    }
    const { target, contactId } = records.get('reader')
    const { responseId, revisionId } = target
    // A released request can lose its assignee. Recover it without a saved response link.
    await api(path + '/submissions/bulk', { responses: [{ id: responseId, version: 1 }], changes: { assigneeId: null } })
    expect((await door.tool(flowName('audience'), { flowId, revisionId, contactId })).result.structuredContent.counts.needsReply).toBe(0)
    const queue = (args = {}) => door.tool(flowName('follow_up_queue'), { flowId, ...args })
    const discovery = (await door.mcp('server/discover')).result
    expect(discovery.instructions).toContain(flowName('follow_up_queue'))
    const firstPage = (await queue({ limit: 2 })).result.structuredContent
    const more = (await queue({ after: firstPage.next })).result.structuredContent
    expect(firstPage.items.length).toBe(2)
    expect(new Set([...firstPage.items, ...more.items].map(item => item.responseId)).size).toBe(cases.length)
    expect(more.next).toBeNull()
    const page = await queue({ assignment: 'unassigned' })
    expect(page.status, errorCode(page)).toBe(200)
    const backlog = page.result.structuredContent
    expect(backlog.items).toMatchObject([{ revisionId, responseId, assigneeId: null }])
    expect(JSON.stringify(backlog)).not.toContain('@')
    const [item] = backlog.items
    const assign = { flowId, revisionId: item.revisionId, responseId: item.responseId, version: item.version,
      expected_revision: item.version, assigneeId: backlog.sponsorId, idempotency_key: randomUUID() }
    const reader = await accessToken(door, { scope: 'pencil.submissions.read pencil.audience.read' })
    const claim = (options = {}) => door.tool(flowName('assign_follow_up'), assign, options)
    expect((await claim({ token: reader })).status).toBe(403)
    expect((await door.tool(flowName('follow_up_queue'), { flowId }, { token: await accessToken(door, { scope: 'pencil.audience.read' }) })).status).toBe(403)
    expect((await door.tool(flowName('follow_up'), target)).result.isError).toBe(true)
    await door.adopt({ ...autonomousPolicy(), rules: [{ id: 'stop', class: '*', do: 'blocked' }] })
    expect(errorCode(await claim())).toBe('policy_blocked')
    await door.adopt({ ...heldPolicy(), rules: [heldPolicy().rules[0]] })
    const waitingAssignment = await door.tool(flowName('assign_follow_up'), { ...assign, idempotency_key: randomUUID() })
    expect(waitingAssignment.result.resultType).toBe('input_required')
    // The door decides again at the yes, so a policy that now forbids the action wins over it.
    await door.adopt({ ...autonomousPolicy(), rules: [{ id: 'stop', class: '*', do: 'blocked' }] })
    expect((await door.decideApproval(waitingAssignment)).body.approval.state).toBe('refused')
    await door.adopt(autonomousPolicy())
    expect((await queue({ assignment: 'unassigned' })).result.structuredContent.items).toEqual(backlog.items)
    await door.adopt(heldPolicy())
    const assigned = await claim()
    expect(assigned.decision.disposition).toBe('review')
    expect(assigned.result.structuredContent.assigneeId).toBe(backlog.sponsorId)
    const assignmentAudit = (await api('/api/app/audit?flowId=' + flowId + '&limit=100')).rows
      .find(row => row.kind === 'submission.assignment_changed')
    expect(assignmentAudit.actor.name).toContain('Agent door conformance for ')
    expect((await claim()).result.structuredContent).toEqual(assigned.result.structuredContent)
    expect(errorCode(await door.tool(flowName('assign_follow_up'), { ...assign, idempotency_key: randomUUID() }))).toBe('revision_conflict')
    expect((await queue({ assignment: 'unassigned' })).result.structuredContent.items).toEqual([])
    const audience = await door.tool(flowName('audience'), { flowId, revisionId, contactId })
    expect(audience.result?.structuredContent).toMatchObject({ counts: { needsReply: 1 }, members: [{ replyToResponseId: responseId }] })
    const listed = (await door.mcp('tools/list')).result.tools.map(tool => tool.name)
    expect(listed).toContain(flowName('send_follow_up'))
    const clock = (offset: number) => new Date(Date.now() + offset * 3600000).toISOString().slice(11, 16)
    const hours = (open: boolean) => api('/api/app/workspace', { timeZone: 'UTC',
      sendingWindowStart: clock(open ? -2 : 1), sendingWindowEnd: clock(2) }, 'PUT')
    await hours(true)
    const read = async (name: string) => {
      const result = await door.tool(flowName('follow_up'), records.get(name).target)
      expect(result.result?.isError, result.result?._meta?.['com.runeditrun/error']?.code).toBeFalsy()
      return result.result.structuredContent
    }
    const propose = async (name: string) => {
      const { review, version } = await read(name)
      return { ...records.get(name).target, review, expected_revision: version, idempotency_key: randomUUID() }
    }
    const send = (args: object) => door.tool(flowName('send_follow_up'), args)
    const approve = async (args: object, beforeDecision?: () => Promise<void>) => {
      const pending = await send(args)
      expect(pending.result?.resultType).toBe('input_required')
      await beforeDecision?.()
      const decision = await door.decideApproval(pending)
      expect(decision.body.approval.state, decision.body.approval.code).toBe('executed')
      return decision.body.approval
    }
    const tick = async () => {
      expect((await (await runtime.getWorker()).scheduled({ scheduledTime: Date.now() })).outcome).toBe('ok')
    }
    await tick()
    expect(edits.has('edited@example.test')).toBe(true)
    const before = await read('reader')
    expect(before).toMatchObject({ permission: 'permitted', review: { contactId }, delivery: null, confirmed: false })
    expect(JSON.stringify(before)).not.toContain('@')
    expect(await read('declined')).toMatchObject({ permission: 'not-granted', review: null })
    const args = await propose('reader')
    const expired = await accessToken(door, { iat: seconds() - 600, exp: seconds() - 300 })
    expect((await door.tool(flowName('send_follow_up'), args, { token: expired })).status).toBe(401)
    const limited = await accessToken(door, { scope: 'pencil.audience.read' })
    expect((await door.tool(flowName('send_follow_up'), args, { token: limited })).status).toBe(403)
    for (const extra of [{ body: 'Different words' }, { to: 'elsewhere@example.test' }, { cc: ['elsewhere@example.test'] }]) {
      const bad = await send({ ...args, review: { ...args.review, ...extra }, idempotency_key: randomUUID() })
      expect(bad.result?.isError).toBe(true)
    }
    let asked: { items: string[] } = { items: [] }
    const approval = await approve(args, async () => {
      // Only Business can refresh the signed envelope. A fresh access token
      // and a restart leave the original decision pending with the same expiry.
      const pending = await send(args)
      const original = pending.result._meta['com.runeditrun/approval']
      asked = (await (await door.personRequest('/agents/api/approvals/' + original.id)).json()).approval.summary
      const { iat, exp, seq } = door.adoptedPolicy
      await door.adopt(heldPolicy(), { revision: door.revision, seq, iat: iat + 1, exp: exp + 1 })
      runtime = await runtime.restart()
      expect((await send(args)).result._meta['com.runeditrun/approval']).toEqual(original)
      expect((await read('reader')).delivery).toBeNull()
      await tick()
      expect(messages.length).toBe(cases.length)
    })
    // The person sees the whole mail before the yes. The door keeps no message text once it has run.
    expect(asked.items).toContain(before.review.body)
    expect(asked.items).toContain('Subject: ' + before.review.subject)
    expect(asked.items.join(' ')).toContain(contactId)
    expect(approval.summary.items).not.toContain(before.review.body)
    expect(messages.length).toBe(cases.length)
    const queued = await read('reader')
    expect(queued.delivery).toBe('queued')
    expect((await door.tool(flowName('close_follow_up'), { ...target, version: queued.version, expected_revision: queued.version,
      idempotency_key: randomUUID() })).result.isError).toBe(true)
    expect((await send(args)).result.structuredContent.delivery).toBe('queued')
    expect((await send({ ...args, responseId: records.get('lost').target.responseId })).result.isError).toBe(true)

    // Withdraw feedback consent via the private edit link after the queue survives a restart.
    await approve(await propose('edited'))
    runtime = await runtime.restart()
    expect(await read('edited')).toMatchObject({ delivery: 'queued', permission: 'permitted' })
    // An invited person's edit page does not call their response anonymous.
    expect((await api(publicPath + '/edit?token=' + edits.get('edited@example.test'))).flow.identity).toBe('identified')
    await api(publicPath + '/edit', { token: edits.get('edited@example.test'),
      answers: [2, false].map((value, i) => ({ stepId: steps[i].id, value })) })
    // Independently suppress the original invitation address.
    await approve(await propose('withdrawn'))
    await api('/api/public/optout', { token: records.get('withdrawn').optOut })
    await approve(await propose('changed'))
    await api('/api/app/distribution/contacts/' + records.get('changed').contactId,
      { name: 'Synthetic recipient', email: 'different@example.test' }, 'PUT')
    runtime = await runtime.restart(bindings)
    await Promise.all([tick(), tick()])
    expect(await read('edited')).toMatchObject({ delivery: 'cancelled', permission: 'not-granted', review: null })
    expect(await read('withdrawn')).toMatchObject({ delivery: 'cancelled', permission: 'opted-out', review: null })
    expect(await read('changed')).toMatchObject({ delivery: 'cancelled', permission: 'no-address', review: null })
    expect(await read('reader')).toMatchObject({ delivery: 'accepted', confirmed: false, review: null })
    expect(messages.length).toBe(cases.length + 1)
    expect(messages.at(-1)?.to).toBe('reader@example.test')
    expect(messages.at(-1)?.text).toBe(before.review.body)
    expect(messages.at(-1)?.subject).toBe(before.review.subject)
    const current = await read('reader')
    const close = { ...target, version: current.version, expected_revision: current.version, idempotency_key: randomUUID() }
    expect((await door.tool(flowName('close_follow_up'), close)).result.structuredContent)
      .toMatchObject({ closedAt: expect.any(String), confirmed: false, delivery: 'accepted' })
    const detail = (name: string) => api(path + '/submissions/' + records.get(name).target.responseId)
    expect((await detail('reader')).followUp).toMatchObject({ delivery: 'accepted', contactedAt: null, closedAt: expect.any(String) })
    expect((await api(path + '/results')).followUp.onTime).toBe(0)
    expect((await queue({ state: 'closed', assignment: 'mine' })).result.structuredContent.items)
      .toMatchObject([{ responseId, delivery: 'accepted' }])
    const audit = await api('/api/app/audit?flowId=' + flowId + '&limit=100')
    expect(audit.rows.find(row => row.kind === 'submission.follow_up_queued')).toMatchObject({
      actor: { name: expect.stringContaining('Agent door conformance for ') }, details: { approvedBy: expect.any(String) },
    })
    expect((await door.tool(flowName('audience'), { flowId, revisionId, contactId })).result.structuredContent)
      .toMatchObject({ counts: { needsReply: 0 }, members: [{ replyToResponseId: null }] })

    const lost = await propose('lost')
    await approve(lost)
    loseReply = true
    await tick()
    loseReply = false
    expect(messages.length).toBe(cases.length + 2)
    runtime = await runtime.restart()
    await tick()
    expect(await read('lost')).toMatchObject({ delivery: 'unknown', confirmed: false, review: null })
    expect((await send(lost)).result.structuredContent.delivery).toBe('queued')
    const again = await send({ ...lost, idempotency_key: randomUUID() })
    expect(again.result._meta['com.runeditrun/error'].code).toBe('revision_conflict')
    expect((await send({ ...lost, expected_revision: (await read('lost')).version, idempotency_key: randomUUID() }))
      .result._meta['com.runeditrun/error'].code).toBe('follow_up_ineligible')

    const unknown = await read('lost')
    expect((await door.tool(flowName('close_follow_up'), { ...records.get('lost').target, version: unknown.version,
      expected_revision: unknown.version, idempotency_key: randomUUID() })).result.structuredContent)
      .toMatchObject({ closedAt: expect.any(String), delivery: 'unknown', confirmed: false })
    expect((await api(path + '/results')).followUp.onTime).toBe(0)

    await approve(await propose('rejected'))
    await tick()
    expect(await read('rejected')).toMatchObject({ delivery: 'rejected', confirmed: false, review: null })
    expect(messages.at(-1)?.to).toBe('rejected@example.test')

    // Age only the executed approval by the policy's one-hour wait.
    // The same sponsor, policy and recipient remain eligible for a fresh request.
    const timed = await approve(await propose('paused'))
    const db = await runtime.getD1Database('DB')
    const aged = new Date(Date.parse(timed.expires_at) - 3600000).toISOString()
    await db.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.expires_at',?)
      WHERE id=? AND state='executed'`).bind(aged, timed.id).run()
    await tick()
    expect(await read('paused')).toMatchObject({ delivery: 'cancelled', reason: 'approval_or_authority', permission: 'permitted' })
    await approve(await propose('paused'))
    await api('/agents/api/pause', { paused: true })
    await tick()
    await api('/agents/api/pause', { paused: false })
    expect((await read('paused')).delivery).toBe('cancelled')

    await approve(await propose('expired'))
    // The same policy revision expires before dispatch. No client runs to renew it.
    const expires = seconds() + 3
    await door.adopt(heldPolicy(), { revision: door.revision, exp: expires })
    await new Promise(resolve => setTimeout(resolve, expires * 1000 - Date.now() + 100))
    await tick()
    await door.adopt(heldPolicy())
    expect(await read('expired')).toMatchObject({ delivery: 'cancelled', reason: 'approval_or_authority' })

    await approve(await propose('revoked'))
    await door.adopt(heldPolicy(), { revision: door.revision, revoked: { agents: [], consents: [door.consent] } })
    await tick()
    door.consent = randomUUID() // a withdrawn consent stays withdrawn: the company connects again
    await door.adopt(heldPolicy())
    expect(await read('revoked')).toMatchObject({ delivery: 'cancelled', reason: 'approval_or_authority' })

    // Supersedes the unconditional external_approval_required handoff under autonomousPolicy().
    await door.adopt(autonomousPolicy())
    const auto = await propose('autonomous')
    expect(errorCode(await send({ ...auto, review: { ...auto.review, subject: 'Changed' },
      idempotency_key: randomUUID() }))).toBe('invalid_arguments')
    const direct = await send(auto)
    expect(direct.decision).toMatchObject({ disposition: 'autonomous', revision: door.revision,
      classes: [{ class: 'external', rule: 'all', facts: { measure: 1, counterparty: 'known' } }] })
    expect(direct.result.structuredContent).toMatchObject({ delivery: 'queued', reason: null })
    expect(direct.result._meta['com.runeditrun/approval']).toBeUndefined()
    expect(direct.result._meta['com.runeditrun/review']).toBeUndefined()
    const native = await api('/api/app/audit?flowId=' + flowId + '&limit=100')
    const entry = native.rows.find(row => row.kind === 'submission.follow_up_queued')
    expect(entry.actor.name).toContain('Agent door conformance for ')
    expect(entry.details.approvedBy).toBeUndefined()
    expect((await send(auto)).result.structuredContent).toEqual(direct.result.structuredContent)
    expect(errorCode(await send({ ...auto, responseId: records.get('declined').target.responseId,
      idempotency_key: randomUUID() }))).toBe('follow_up_ineligible')
    expect(messages.length).toBe(cases.length + 3)
    runtime = await runtime.restart()
    await Promise.all([tick(), tick()])
    expect(await read('autonomous')).toMatchObject({ delivery: 'accepted', confirmed: false, review: null })
    expect(messages.slice(cases.length + 3)).toMatchObject([
      { to: 'autonomous@example.test', subject: auto.review.subject, text: auto.review.body },
    ])
    expect(errorCode(await send({ ...auto, idempotency_key: randomUUID() }))).toBe('revision_conflict')

    const external = (rule: object) => ({ ...autonomousPolicy(), reviewers: ['sponsor'],
      rules: [{ id: 'outside', class: 'external', ...rule }, ...autonomousPolicy().rules] })
    const reviewPolicy = external({ do: 'review' })
    await door.adopt(reviewPolicy)
    const reviewArgs = await propose('review')
    const reviewed = await send(reviewArgs)
    expect(reviewed.decision).toMatchObject({ disposition: 'review', classes: [{ rule: 'outside' }] })
    expect(reviewed.result.structuredContent.delivery).toBe('queued')
    const reviewId = reviewed.result._meta['com.runeditrun/review'].id
    const feed = (await api('/agents/api/reviews')).reviews.find(item => item.id === reviewId)
    expect(feed).toMatchObject({ decision_id: reviewed.decision.id, tool: flowName('send_follow_up'), state: 'open',
      summary: { target: { id: reviewArgs.responseId }, items: expect.arrayContaining([reviewArgs.review.body]) } })
    await tick()
    expect(await read('review')).toMatchObject({ delivery: 'accepted', confirmed: false })
    expect(messages.at(-1)?.to).toBe('review@example.test')
    expect((await api('/agents/api/reviews/' + reviewId + '/reviewed', {})).review.state).toBe('reviewed')

    // Use a fresh agent so this limit is independent of the earlier invitations.
    const cappedAgent = randomUUID()
    const cappedToken = await accessToken(door, { act: { sub: cappedAgent, name: 'Limited agent', specialist: surface.specialist } })
    const capped = (args: object) => door.tool(flowName('send_follow_up'), args, { token: cappedToken })
    const blocked = external({ do: 'blocked' })
    const cap = (max: number) => ({ ...blocked, rules: [...blocked.rules,
      { id: 'one', class: 'external', seed: 'pencil', agent: cappedAgent, counterparty: 'known', max, max_per_day: 1, do: 'autonomous' }] })
    const first = await propose('limit'), excess = await propose('excess')
    await door.adopt(cap(0))
    expect(errorCode(await capped(first))).toBe('policy_blocked')
    expect((await read('limit')).delivery).toBeNull()
    await door.adopt(cap(1))
    expect((await capped(first)).decision).toMatchObject({ disposition: 'autonomous', classes: [{ rule: 'one' }] })
    const denied = await capped(excess)
    expect(errorCode(denied)).toBe('policy_blocked')
    expect(denied.decision).toMatchObject({ disposition: 'blocked', classes: [{ rule: 'outside' }] })
    expect((await read('excess')).delivery).toBeNull()
    await tick()
    expect((await read('limit')).delivery).toBe('accepted')
    expect(messages.at(-1)?.to).toBe('limit@example.test')

    // A new policy never upgrades an old operation or substitutes for a missing approval.
    await door.adopt(autonomousPolicy())
    expect((await send(excess)).result.structuredContent.delivery).toBe('queued')
    await door.adopt(heldPolicy())
    runtime = await runtime.restart()
    await tick()
    const cancelled = { delivery: 'cancelled', reason: 'approval_or_authority' }
    expect(await read('excess')).toMatchObject(cancelled)
    const refused = await send(await propose('excess'))
    expect(refused.result.resultType).toBe('input_required')
    expect((await door.decideApproval(refused, 'reject')).body.approval.state).toBe('rejected')
    expect(await read('excess')).toMatchObject(cancelled)
    await approve(await propose('excess'))
    await door.adopt(autonomousPolicy())
    await tick()
    expect(await read('excess')).toMatchObject(cancelled)
    expect((await send(await propose('excess'))).result.structuredContent.delivery).toBe('queued')
    // A revision number names one document: a different one under it is refused.
    await expect(door.adopt(blocked, { revision: door.revision })).rejects.toThrow('policy_stale')
    await door.adopt(blocked)
    await tick()
    expect(await read('excess')).toMatchObject(cancelled)
    const blockedArgs = await propose('excess')
    expect(errorCode(await send(blockedArgs))).toBe('policy_blocked')
    await door.adopt(null)
    expect(errorCode(await send(blockedArgs))).toBe('policy_unset')

    // Same recipient and permission, but an edited response invalidates the exact proposal.
    await door.adopt(autonomousPolicy())
    expect((await send(await propose('revised'))).result.structuredContent.delivery).toBe('queued')
    await api(publicPath + '/edit', { token: edits.get('revised@example.test'),
      answers: [3, true].map((value, i) => ({ stepId: steps[i].id, value })) })
    await tick()
    expect(await read('revised')).toMatchObject({ ...cancelled, permission: 'permitted' })

    // Losing the assignment or closing from the signed-in inbox stops queued work.
    const unassigned = (await send(await propose('unassigned'))).result.structuredContent
    await api(path + '/submissions/bulk', { responses: [{ id: unassigned.responseId, version: unassigned.version }],
      changes: { assigneeId: null } })
    const cancel = (await send(await propose('cancel'))).result.structuredContent
    await api(path + '/submissions/' + cancel.responseId + '/outcome',
      { version: cancel.version, contacted: false, outcome: 'Closed before dispatch.' })
    await tick()
    expect((await detail('unassigned')).followUp).toMatchObject({ delivery: 'cancelled', isAssignee: false })
    expect(await read('cancel')).toMatchObject({ delivery: 'cancelled', reason: 'closed', confirmed: false })
    expect((await capped(await propose('excess'))).result.structuredContent.delivery).toBe('queued')
    await api('/agents/api/agents/' + cappedAgent + '/revoke', {})
    await tick()
    expect(await read('excess')).toMatchObject(cancelled)

    // Damage only retained evidence in the disposable database, never synthesize an authorization.
    const storage = await runtime.getD1Database('DB')
    const incomplete = await send(await propose('excess'))
    expect(incomplete.result.structuredContent.delivery).toBe('queued')
    await storage.prepare('UPDATE agent_door_audit SET evidence=NULL WHERE id=?').bind(incomplete.decision.id).run()
    await tick()
    expect(await read('excess')).toMatchObject(cancelled)
    const stale = await send(await propose('excess'))
    await storage.prepare("UPDATE agent_door_calls SET digest='' WHERE decision_id=?").bind(stale.decision.id).run()
    await tick()
    expect(await read('excess')).toMatchObject(cancelled)
    await door.adopt(reviewPolicy)
    const orphan = await send(await propose('excess'))
    await storage.prepare("UPDATE agent_door_reviews SET saved='{}' WHERE id=?").bind(orphan.result._meta['com.runeditrun/review'].id).run()
    await tick()
    expect(await read('excess')).toMatchObject(cancelled)
    expect(messages.length).toBe(cases.length + 6)

    const named = heldPolicy()
    named.rules[0].approver = ['person:' + sub, 'role:owner']
    await door.adopt(named)
    const namedApproval = await approve(await propose('excess'), async () => {
      expect((await read('excess')).delivery).toBe('cancelled')
    })
    expect((await read('excess')).delivery).toBe('queued')
    expect(namedApproval.approvals.map(mark => mark.ref).sort()).toEqual(['person:' + sub, 'role:owner'])
    // Reopen the same storage without the installation's pairing.
    const unpaired = Object.fromEntries(Object.entries(bindings).filter(([key]) => !key.startsWith('RER_OWNER_CLAIM_')))
    runtime = await runtime.restart(unpaired)
    await tick()
    runtime = await runtime.restart(bindings)
    expect(await read('excess')).toMatchObject(cancelled)
    await door.adopt(heldPolicy())
    await approve(await propose('disabled'))
    runtime = await runtime.restart({ ...bindings, MAIL_PROVIDER: 'none' })
    await tick()
    expect(await read('disabled')).toMatchObject({ delivery: 'handoff', dependency: 'respondent_email_unavailable' })
    await door.adopt(autonomousPolicy())
    expect((await send(await propose('excess'))).result.structuredContent)
      .toMatchObject({ delivery: 'handoff', reason: 'respondent_email_unavailable' })
    await door.adopt(heldPolicy())
    expect((await read('handoff')).dependency).toBe('respondent_email_unavailable')
    await approve(await propose('handoff'))
    const handoff = await detail('handoff')
    expect(handoff.followUp).toMatchObject({ delivery: 'handoff', closedAt: null,
      contactEmail: 'handoff@example.test', deliveryReason: 'respondent_email_unavailable' })
    const handed = records.get('handoff').target.responseId
    expect((await read('handoff')).inbox).toBe('/app/flows/' + flowId + '/inbox?followUp=' + handed)
    await api(path + '/submissions/' + handed + '/outcome',
      { version: handoff.submission.version, contacted: true, outcome: 'Synthetic operator confirmed contact.' })
    expect(await read('handoff')).toMatchObject({ confirmed: true, contactedAt: expect.any(String), review: null })
    const nativeRate = (await api(path + '/results')).followUp
    expect(nativeRate.onTime).toBe(1)
    expect((await door.tool(flowName('results'), { flowId, revisionId })).result.structuredContent.followUp).toEqual(nativeRate)
    runtime = await runtime.restart(bindings)

    await hours(false)
    await approve(await propose('late'))
    await tick()
    const held = await read('late')
    expect(held.delivery).toBe('queued')
    expect(Date.parse(held.scheduledFor)).toBeGreaterThan(Date.now())
    const waiting = await send(await propose('excess'))
    expect(waiting.result.resultType).toBe('input_required')
    await api('/agents/api/pause', { paused: true })
    // A pause ends what waits for a yes, so there is nothing left to decide.
    expect((await door.decideApproval(waiting, 'reject')).body.approval).toMatchObject({ state: 'refused', code: 'approval_authority_lost' })
    await api(path + '/submissions/' + held.responseId + '/outcome',
      { version: held.version, contacted: false, outcome: 'Cancelled before the next sending window.' })
    runtime = await runtime.restart()
    await tick()
    expect((await detail('late')).followUp).toMatchObject({ delivery: 'cancelled', deliveryReason: 'closed', contactedAt: null })
    await api('/agents/api/pause', { paused: false })
    await hours(true)
    await approve(await propose('stopped'))
    const stopped = seconds()
    await api('/api/rer/business-settings', { settings: await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
      v: 1, iss: issuer, aud: origin, sub: installationId, business, email, owner_id: sub,
      jti: randomUUID(), iat: stopped, exp: stopped + 300, rev: 2, values: {}, logo: null, team: null, detached: true,
    }) })
    await tick()
    expect((await detail('stopped')).followUp.delivery).toBe('cancelled')
    expect(messages.length).toBe(cases.length + 6)
    expect(door.points.every(point => point.ok)).toBe(true)
  } finally { await runtime.dispose() }
}, 60_000)
