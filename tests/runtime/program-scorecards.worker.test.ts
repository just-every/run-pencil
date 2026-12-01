import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft, WorkspaceSettings } from '../../src/core/app/api'
import type { SavedDashboard, SavedViewDetail } from '../../src/core/features/reporting'
import type { ScorecardOptions, ScorecardReport } from '../../src/core/features/reporting/scorecardModel'
import { developmentInbox } from '../helpers/mail-capture.mjs'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { matureLoad } from './load-time-fixture'
import { actionsHttp } from './actions-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
type Session = { sessionId: string; sessionToken: string; loadTime: string; revisionId: string }
let cookie = '', serial = 0
const request = (path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST', session = cookie) =>
  SELF.fetch('http://localhost' + path, {
    method, redirect: 'manual',
    headers: { Host: 'localhost', Origin: 'http://localhost', cookie: session, 'content-type': 'application/json', 'CF-Connecting-IP': `198.18.211.${++serial % 250}` },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })

async function call<T>(path: string, data?: unknown, method?: string): Promise<T> {
  const response = await request(path, data, method)
  expect(response.ok, response.ok ? path : `${path}: ${await response.text()}`).toBe(true)
  return response.json<T>()
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  await call('/health')
  const owner = await env.DB.prepare('SELECT email FROM operators ORDER BY created_at,id LIMIT 1').first<{ email: string }>()
  await call('/auth/magic-link', { email: owner!.email })
  const inbox = await developmentInbox(path => SELF.fetch('http://localhost' + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), owner!.email)
  const login = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
  expect(login.status).toBe(303)
  cookie = login.headers.get('set-cookie')!.split(';')[0]
})

contract('PROG-003', 'program dashboards report a quarter of zoned NPS, CSAT and CES scores, confirmed invitation rates and disclosure-safe agent breakdowns', async () => {
  const workspace = await call<WorkspaceSettings>('/api/app/workspace')
  await call('/api/app/workspace', { timeZone: 'America/New_York', sendingWindowStart: workspace.sendingWindowStart, sendingWindowEnd: workspace.sendingWindowEnd }, 'PUT')
  const slug = 'quarter-scorecard'
  const flow = await call<{ id: string }>('/api/app/flows', { slug, title: 'Customer experience pulse' })
  const path = `/api/app/flows/${flow.id}`
  const draft = () => call<BuilderDraft>(path + '/draft')
  const publish = async () => (await call<{ revision: { id: string } }>(path + '/publish', { expectedVersion: (await draft()).flow.draftVersion })).revision.id
  for (const step of [
    { kind: 'question', questionType: 'nps', prompt: 'Would you recommend us?', required: true },
    { kind: 'question', questionType: 'csat', prompt: 'How satisfied were you?', required: true },
    { kind: 'question', questionType: 'ces', prompt: 'How easy was it?', required: true },
    { kind: 'completion', questionType: null, prompt: 'Thank you.' },
  ]) await call(path + '/draft/steps', { expectedVersion: (await draft()).flow.draftVersion, step })
  await call(path + '/draft/settings', {
    expectedVersion: (await draft()).flow.draftVersion,
    settings: { identityMode: 'anonymous', hiddenFields: [
      { id: 'agent', name: 'agent', type: 'text', category: 'plain' },
      { id: 'account', name: 'account', type: 'text', category: 'plain' },
    ] },
  }, 'PUT')
  const [npsId, csatId, cesId] = (await draft()).steps.filter(step => step.kind === 'question').map(step => step.id)
  const firstRevision = await publish()
  await env.DB.prepare('UPDATE flow_revisions SET published_at=? WHERE id=?').bind('2025-01-06T05:00:00.000Z', firstRevision).run()

  const contactIds = []
  for (let index = 0; index < 8; index++) {
    const contact = await call<{ id: string }>('/api/app/distribution/contacts', { name: `Recipient ${index}`, email: `scorecard-${index}@example.test` })
    contactIds.push(contact.id)
  }
  const collector = await call<{ id: string }>(path + '/collectors', { name: 'Campaign attribution', channel: 'qr' })
  const launch = await call<{ id: string }>(path + '/distribution', { contactIds, collectorId: collector.id, commandKey: 'quarter-scorecard-cohort' })
  // Pre-SMS launches omit the channel from their policy even when attributed to a named collector.
  await env.DB.prepare("UPDATE invitation_launches SET policy_json=json_remove(policy_json,'$.channel') WHERE id=?").bind(launch.id).run()
  const participants = (await env.DB.prepare(`SELECT p.token, d.id AS deliveryId FROM invitation_participants p
    JOIN mail_deliveries d ON d.participant_id=p.id AND d.kind='invitation' WHERE p.launch_id=? ORDER BY p.email_snapshot`)
    .bind(launch.id).all<{ token: string; deliveryId: string }>()).results
  expect(participants).toHaveLength(8)
  const attempt = env.DB.prepare('INSERT INTO mail_delivery_attempts(id,delivery_id,ordinal,event,created_at) VALUES(?,?,?,?,?)')
  await env.DB.batch([
    ...participants.slice(0, 7).map((participant, index) => attempt.bind(`quarter-send-${index}`, participant.deliveryId, 1, index < 6 ? 'sent' : 'permanent', '2025-01-06T05:00:00.000Z')),
    attempt.bind('quarter-retry-accepted', participants[0].deliveryId, 2, 'sent', '2025-01-13T05:30:00.000Z'),
  ])

  const responseIds: string[] = []
  const submit = async (agent: string, scores: [number, number, number], at: string, invitationToken?: string) => {
    const respondent = `/api/public/flows/${slug}`
    const session = await call<Session>(respondent + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
    await matureLoad(session)
    const responseNumber = responseIds.length + 1
    const account = responseNumber <= 5 ? 'Northstar' : `Small-account-${responseNumber}`
    const receipt = await call<{ responseId: string; disposition: string }>(respondent + '/responses', {
      ...session, invitationToken, idempotencyKey: 'scorecard-' + session.sessionId, hidden: { agent, account },
      answers: [npsId, csatId, cesId].map((stepId, index) => ({ stepId, value: scores[index] })),
    })
    expect(receipt.disposition).toBe('released')
    await env.DB.prepare('UPDATE responses SET completed_at=?, released_at=?, updated_at=? WHERE id=?')
      .bind(at, at, at, receipt.responseId).run()
    responseIds.push(receipt.responseId)
  }
  const firstNps = [10, 9, 9, 10, 8, 9, 10, 7, 6, 0]
  for (const [index, nps] of firstNps.entries()) {
    const agent = index < 5 ? 'Ava' : 'Bo'
    const csat = [5, 4, 4, 5, 3, 4, 5, 1, 2, 3][index]
    await submit(agent, [nps, csat, index < 5 ? 1 : 7], '2025-01-06T05:00:00.000Z', index === 0 ? participants[0].token : undefined)
  }
  for (let index = 0; index < 5; index++) {
    await submit('Casey', [0, 4, 4], '2025-01-13T05:00:00.000Z', index === 0 ? participants[1].token : undefined)
  }
  for (const csat of [4, 4, 5, 4, 2]) await submit('Ava', [10, csat, 4], '2025-01-20T12:00:00.000Z')
  const secondRevision = await publish()
  await env.DB.prepare('UPDATE flow_revisions SET published_at=? WHERE id=?').bind('2025-01-27T05:00:00.000Z', secondRevision).run()
  for (let week = 3; week < 12; week++) {
    const stamp = new Date(Date.UTC(2025, 0, 6 + 7 * week, 12)).toISOString()
    for (let index = 0; index < 5; index++) await submit('Casey', [10, 4, 4], stamp)
  }
  for (let index = 0; index < 2; index++) await submit('Small-team-identity', [9, 1, 4], '2025-03-31T12:00:00.000Z')

  const { view } = await call<SavedViewDetail>(path + '/saved-views', { name: 'Quarter survey', revisionId: secondRevision })
  const dashboards = '/api/app/report-dashboards'
  const dashboard = await call<SavedDashboard>(dashboards, { name: 'Customer experience', scope: 'program', viewIds: [view.id] })
  const scorecard = `${dashboards}/${dashboard.id}/scorecards/${flow.id}`
  const source = await call<ScorecardOptions>(scorecard)
  expect(source).toMatchObject({ zone: 'America/New_York', hiddenFields: [{ id: 'account', name: 'account' }, { id: 'agent', name: 'agent' }] })
  expect(source.questions.map(question => question.type).sort()).toEqual(['ces', 'csat', 'nps'])
  const trend = (stepId: string, extra: Record<string, string> = {}) => scorecard + '/trends?' + new URLSearchParams({ stepId, from: '2025-01-06', to: '2025-04-07', ...extra })
  const nps = await call<ScorecardReport>(trend(npsId))
  expect(nps).toMatchObject({ type: 'nps', unit: 'week', zone: 'America/New_York', threshold: 5 })
  expect(nps.periods.map(period => period.stats?.score ?? null)).toEqual([40, -100, ...Array(10).fill(100), null])
  const [first, second] = nps.periods
  expect(first).toMatchObject({
    startAt: '2025-01-06T05:00:00.000Z',
    stats: { answered: 10, shares: [{ label: 'Promoters', percentage: 60 }, { label: 'Passives', percentage: 20 }, { label: 'Detractors', percentage: 20 }] },
    responseRate: { invited: 6, responded: 2, percentage: 100 / 3 },
  })
  // 6 promoters, 2 passives and 2 detractors. Variance of a -1/0/+1 answer is 0.8 - 0.4² = 0.64.
  expect(first.stats?.marginOfError).toBeCloseTo(1.96 * 100 * Math.sqrt(0.64 / 10), 8)
  expect(first.stats?.distribution[10]).toEqual({ answer: 10, count: 3, share: 30 })
  expect(second).toMatchObject({ stats: { answered: 5, score: -100, marginOfError: 0 }, responseRate: null })
  expect(nps.periods[3].revisions).toContainEqual(expect.objectContaining({ revisionId: secondRevision, revisionNumber: 2 }))
  expect(nps.periods[9].startAt).toBe('2025-03-10T04:00:00.000Z')
  expect(nps.periods.at(-1)).toMatchObject({ stats: null, responseRate: null })

  const csat = await call<ScorecardReport>(trend(csatId, { breakdown: 'hidden:agent' }))
  expect(csat.periods[0].stats).toMatchObject({ answered: 10, score: 60 })
  expect(csat.breakdown).toMatchObject({ hasSuppressedGroups: true, groups: [
    { label: 'Ava', stats: { answered: 10, score: 80 } },
    { label: 'Casey', stats: { answered: 50, score: 100 } },
  ] })
  expect(csat.breakdown?.groups[0].stats.marginOfError).toBeCloseTo(1.96 * 100 * Math.sqrt(0.8 * 0.2 / 10), 8)
  expect(JSON.stringify(csat)).not.toContain('Small-team-identity')
  const byAccount = await call<ScorecardReport>(trend(csatId, { breakdown: 'hidden:account' }))
  expect(responseIds.length - 5).toBeGreaterThan(50)
  expect(byAccount.breakdown).toMatchObject({ hasSuppressedGroups: true, groups: [
    { label: 'Northstar', stats: { answered: 5, score: 80 } },
  ] })
  expect(JSON.stringify(byAccount)).not.toContain('Small-account-')
  const ces = await call<ScorecardReport>(trend(cesId, { breakdown: 'channel' }))
  expect(ces.periods[0].stats).toMatchObject({ answered: 10, score: 4, marginOfError: 1.96 })
  expect(ces.periods[0].stats?.distribution.at(-1)).toEqual({ answer: 7, count: 5, share: 50 })
  expect(ces.breakdown?.hasSuppressedGroups).toBe(true)

  await call('/api/app/analysis/policies', { autorunEnabled: true, autorunMinimum: 5, selection: 'highest-impact', disclosureThreshold: 2 }, 'PUT')
  const lowerThreshold = await call<ScorecardReport>(trend(csatId, { breakdown: 'hidden:agent' }))
  expect(lowerThreshold.breakdown).toMatchObject({ hasSuppressedGroups: false, groups: [
    { label: 'Ava', stats: { score: 80 } }, { label: 'Bo', stats: { score: 40 } },
    { label: 'Casey', stats: { score: 100 } }, { label: 'Small-team-identity', stats: { answered: 2, score: 0 } },
  ] })
  const byChannel = await call<ScorecardReport>(trend(csatId, { breakdown: 'channel' }))
  expect(byChannel.breakdown).toMatchObject({ hasSuppressedGroups: false, groups: [
    { label: 'email', stats: { answered: 2, score: 100 } },
    { label: 'web', stats: { answered: 65 } },
  ] })
  expect((await request(trend(npsId, { breakdown: 'hidden:undeclared' }))).status).toBe(400)
  expect((await request(trend(npsId), undefined, 'GET', '')).status).toBe(401)
  const otherCompany = await actionsHttp()
  expect((await otherCompany.call(scorecard)).status).toBe(404)
  expect((await otherCompany.call(trend(npsId))).status).toBe(404)
  expect((await request(`${dashboards}/${dashboard.id}/scorecards/${otherCompany.flowId}`)).status).toBe(404)

  await call('/api/app/analysis/policies', { autorunEnabled: true, autorunMinimum: 5, selection: 'highest-impact', disclosureThreshold: 5 }, 'PUT')
  expect((await request(`/api/app/responses/${responseIds[0]}`, undefined, 'DELETE')).status).toBe(204)
  const afterErasure = await call<ScorecardReport>(trend(csatId, { breakdown: 'hidden:account' }))
  expect(afterErasure.periods[0]).toMatchObject({ stats: { answered: 9 }, responseRate: { invited: 6, responded: 1 } })
  expect(afterErasure.breakdown).toEqual({ groups: [], hasSuppressedGroups: true })
  expect(JSON.stringify(afterErasure)).not.toContain('Northstar')
}, 120_000)
