import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import type { MailMessage } from '../../src/base/operator-auth/index.mjs'
import type { WorkerBindings } from '../../src/core/app/environment'
import { runScheduledMaintenance } from '../../src/core/app/maintenance'
import worker from '../../src/core/app/worker'
import { ReportScheduleDispatcher } from '../../src/core/features/notifications/report-schedule-dispatcher'
import type { ReportScheduleSettings, SavedViewDetail, SharedReport } from '../../src/core/features/reporting'
import { contract } from '../../src/test/contract'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/mail-capture.mjs'
import { collectSharedReportScenario } from '../shared-report-scenario'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
const origin = 'http://localhost'
let serial = 0
let cookie = ''
let owner: { id: string; email: string; workspaceId: string }
const clock = (at: string) => vi.setSystemTime(new Date(at))
const tick = () => runScheduledMaintenance({ scheduledTime: Date.now(), cron: '* * * * *', noRetry() {} } as ScheduledController,
  { ...env, AI_ENABLED: 'false', APP_ORIGIN: origin } as WorkerBindings)

function request(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST', session = cookie) {
  return SELF.fetch(origin + path, {
    method, redirect: 'manual',
    headers: { Host: 'localhost', Origin: origin, Cookie: session, 'content-type': 'application/json', 'CF-Connecting-IP': `198.18.187.${++serial % 250}` },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
}

async function call<T>(path: string, data?: unknown, method?: string): Promise<T> {
  const response = await request(path, data, method)
  expect(response.ok, response.ok ? path : `${path}: ${await response.text()}`).toBe(true)
  return response.status === 204 ? undefined as T : response.json<T>()
}

async function login(email: string) {
  await call('/auth/magic-link', { email })
  const inbox = await developmentInbox(path => SELF.fetch(origin + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), email)
  const response = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
  expect(response.status).toBe(303)
  return response.headers.get('set-cookie')!.split(';')[0]
}

async function captured(viewId: string) {
  const result = await env.DB.prepare(`SELECT m.message FROM rer_mail_development_outbox m JOIN saved_report_deliveries d
    ON d.id=json_extract(m.message,'$.deliveryId') WHERE d.view_id=? ORDER BY d.due_date`).bind(viewId).all<{ message: string }>()
  return result.results.map(row => JSON.parse(row.message) as MailMessage)
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  await call('/health')
  owner = (await env.DB.prepare('SELECT id,email,workspace_id AS workspaceId FROM operators ORDER BY created_at,id LIMIT 1').first<typeof owner>())!
})
function resetScheduleState() { vi.useRealTimers(); cookie = '' }

async function sendScheduledReports() {
  vi.useFakeTimers({ toFake: ['Date'] })
  clock('2026-10-30T17:00:00.000Z')
  cookie = await login(owner.email)
  await call('/api/app/workspace', { timeZone: 'America/New_York', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, 'PUT')
  const fixture = await collectSharedReportScenario(call, 'scheduled-plan-renewals')
  const detail = await call<SavedViewDetail>(fixture.path + '/saved-views', {
    name: 'Plan and renewal report', revisionId: fixture.revisionId, filter: {},
    charts: [fixture.planId, fixture.renewalId, fixture.textId],
    cohorts: [{ id: 'comparison', name: 'Main campaign', filter: { collectorId: fixture.subsetCollectorId } }],
    crosstabs: [
      { id: 'plans', rows: `question:${fixture.planId}`, columns: `question:${fixture.renewalId}` },
      { id: 'features', rows: `question:${fixture.multiId}`, columns: `question:${fixture.renewalId}` },
      { id: 'identity', rows: `hidden:${fixture.identityFieldId}`, columns: `question:${fixture.renewalId}` },
      { id: 'observed', rows: `hidden:${fixture.observedFieldId}`, columns: `question:${fixture.renewalId}` },
    ],
  })
  const root = `/api/app/saved-views/${detail.view.id}`
  const { token } = await call<{ token: string }>(root + '/shares', {})
  const shared = await (await request(`/api/public/reports/${token}`, undefined, 'GET', '')).json<SharedReport>()
  expect(shared).toEqual(detail.report)
  const [overall, subset] = shared.cohorts
  expect(overall.responseCount).toBe(43)
  expect(overall.questions.find(question => question.id === fixture.planId)?.distribution).toContainEqual({ label: 'Scale', count: 8 })
  const withheld = overall.crosstabs.find(cross => cross.id === 'plans')!
  expect(withheld).toMatchObject({ withheld: true, reason: expect.stringContaining('recoverable') })
  expect(subset).toMatchObject({ responseCount: 40, breakdownWithheld: true, questions: [], crosstabs: [] })

  const recipientId = crypto.randomUUID(), otherId = crypto.randomUUID(), otherWorkspace = crypto.randomUUID()
  const recipient = 'scheduled-reviewer@example.test', other = 'foreign-reviewer@example.test', now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO workspaces(id,name,time_zone,created_at,updated_at) VALUES(?,?,?,?,?)').bind(otherWorkspace, 'Other company', 'UTC', now, now),
    ...[[recipientId, owner.workspaceId, recipient], [otherId, otherWorkspace, other]].map(([id, workspace, email]) =>
      env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(id, workspace, email, 'Review operator', now, now)),
  ])
  const path = root + '/schedule'
  const { operators } = await call<ReportScheduleSettings>(path)
  expect(operators.map(operator => operator.id)).toContain(recipientId)
  expect(operators.map(operator => operator.id)).not.toContain(otherId)
  expect((await request(path, { cadence: 'weekly', operatorIds: [recipientId] }, 'PUT', '')).status).toBe(401)
  expect((await request(path, { cadence: 'weekly', operatorIds: [recipientId, otherId] }, 'PUT')).status).toBe(400)
  expect((await call<ReportScheduleSettings>(path)).schedule).toBeNull()
  const foreignSession = await login(other)
  expect((await request(path, undefined, 'GET', foreignSession)).status).toBe(404)
  expect((await request(root, undefined, 'GET', foreignSession)).status).toBe(404)
  expect((await request(path, { cadence: 'weekly', operatorIds: [otherId] }, 'PUT', foreignSession)).status).toBe(404)
  const input = { cadence: 'weekly', operatorIds: [recipientId] }
  expect((await call<ReportScheduleSettings>(path, input, 'PUT')).schedule).toMatchObject({ cadence: 'weekly', nextDueDate: '2026-11-02', enabled: true })
  expect((await request(path, undefined, 'DELETE', foreignSession)).status).toBe(404)
  await call('/api/app/analysis/policies', { autorunEnabled: true, autorunMinimum: 5, selection: 'highest-impact', disclosureThreshold: 1 }, 'PUT')

  clock('2026-11-02T13:59:00.000Z') // 08:59 local, after the daylight-saving change.
  await tick()
  expect(await captured(detail.view.id)).toHaveLength(0)
  clock('2026-11-02T14:00:00.000Z')
  await Promise.all([tick(), tick()])
  await tick()
  const first = await captured(detail.view.id)
  expect(first).toHaveLength(1)
  clock('2026-11-09T14:00:00.000Z')
  await tick()
  await tick()
  const second = await captured(detail.view.id)
  expect(second).toHaveLength(1) // The test inbox retains messages for seven days.
  const mail = [...first, ...second]
  expect(mail[0].deliveryId).not.toBe(mail[1].deliveryId)
  const documentPath = `/app/saved-views/${detail.view.id}`
  for (const [index, message] of mail.entries()) {
    expect(message.to).toEqual([recipient])
    expect(message.from).toBe('no-reply@pencil.test')
    expect(message.headers).toEqual({ 'Auto-Submitted': 'auto-generated' })
    expect(message.text).toContain(`Scheduled for ${['2026-11-02', '2026-11-09'][index]}`)
    expect(message.text).toContain('Disclosure threshold 5')
    expect(message.text).toContain('Responses: 43')
    expect(message.text).toContain('Scale: 8')
    expect(message.text).toContain('Guides × Renew: 23')
    expect(message.text).toContain(subset.reason!)
    if (withheld.withheld) expect(message.text).toContain(withheld.reason)
    expect(message.text).not.toContain('Scale × Renew: 3')
    expect(message.text).toContain(shared.protectionNotice)
    expect(message.html).toContain(`href="${origin}${documentPath}"`)
    const serialized = JSON.stringify(message)
    for (const privateValue of [...fixture.receipts, fixture.excerpt, fixture.identityValue, fixture.rareValue, fixture.identityFieldId, token, other]) {
      expect(serialized).not.toContain(privateValue)
    }
  }
  const signedOut = await request(documentPath, undefined, 'GET', '')
  expect(signedOut.status).toBe(302)
  const signIn = new URL(signedOut.headers.get('Location')!)
  expect(signIn.pathname).toBe('/signin')
  expect(signIn.searchParams.get('returnTo')).toBe(documentPath)
  expect((await request(root, undefined, 'GET', '')).status).toBe(401)
  expect((await call<SavedViewDetail>(root)).report).toEqual(shared)
  expect((await call<ReportScheduleSettings>(path)).schedule).toMatchObject({ nextDueDate: '2026-11-16', recipients: [{ operatorId: recipientId, lastStatus: 'sent', lastDueDate: '2026-11-09' }] })
  await call(path, undefined, 'DELETE')
  clock('2026-11-16T14:00:00.000Z')
  await tick()
  expect(await captured(detail.view.id)).toEqual(second)
  expect((await env.DB.prepare('SELECT status FROM saved_report_deliveries WHERE view_id=? ORDER BY due_date').bind(detail.view.id).all()).results).toEqual([{ status: 'sent' }, { status: 'sent' }])
}

async function stopMailForDepartedRecipients() {
  vi.useFakeTimers({ toFake: ['Date'] })
  clock('2026-12-30T10:00:00.000Z')
  cookie = await login(owner.email)
  await call('/api/app/workspace', { timeZone: 'Pacific/Auckland', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, 'PUT')
  const fixture = await collectSharedReportScenario(call, 'monthly-plan-renewals')
  const { view } = await call<SavedViewDetail>(fixture.path + '/saved-views', {
    name: 'Monthly report', revisionId: fixture.revisionId, filter: {}, charts: [], cohorts: [], crosstabs: [],
  })
  const path = `/api/app/saved-views/${view.id}/schedule`
  const departed = crypto.randomUUID(), now = new Date().toISOString()
  await env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .bind(departed, owner.workspaceId, 'departed-reviewer@example.test', 'Departing operator', now, now).run()
  expect((await call<ReportScheduleSettings>(path, { cadence: 'monthly', operatorIds: [owner.id, departed] }, 'PUT')).schedule?.nextDueDate).toBe('2027-01-01')
  await env.DB.prepare("UPDATE oa_operators SET status='inactive' WHERE id=(SELECT auth_id FROM operator_auth_links WHERE operator_id=?)").bind(departed).run()
  clock('2026-12-31T19:59:00.000Z')
  await tick()
  expect(await captured(view.id)).toHaveLength(0)
  clock('2026-12-31T20:00:00.000Z') // January 1, 09:00 in Auckland.
  await tick()
  await tick()
  expect(await captured(view.id)).toHaveLength(1)
  clock('2027-01-31T20:00:00.000Z')
  await tick()
  await tick()
  expect((await captured(view.id)).map(message => message.to)).toEqual([[owner.email]])
  expect((await env.DB.prepare('SELECT operator_id,due_date,status FROM saved_report_deliveries WHERE view_id=? ORDER BY due_date').bind(view.id).all()).results).toEqual([
    { operator_id: owner.id, due_date: '2027-01-01', status: 'sent' },
    { operator_id: owner.id, due_date: '2027-02-01', status: 'sent' },
  ])
}

async function refreshReportsAfterErasure() {
  vi.useFakeTimers({ toFake: ['Date'] })
  clock('2027-02-02T10:00:00.000Z')
  cookie = await login(owner.email)
  await call('/api/app/workspace', { timeZone: 'UTC', sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, 'PUT')
  const fixture = await collectSharedReportScenario(call, 'report-delivery-races')
  const { view } = await call<SavedViewDetail>(fixture.path + '/saved-views', { name: 'Report delivery races', revisionId: fixture.revisionId })
  const path = `/api/app/saved-views/${view.id}/schedule`
  const reviewerId = crypto.randomUUID(), reviewerEmail = 'schedule-race-reviewer@example.test'
  await env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .bind(reviewerId, owner.workspaceId, reviewerEmail, 'Review operator', new Date().toISOString(), new Date().toISOString()).run()
  await call(path, { cadence: 'weekly', operatorIds: [owner.id, reviewerId] }, 'PUT')
  const { revision } = (await env.DB.prepare('SELECT revision FROM saved_report_schedules WHERE view_id=?').bind(view.id).first<{ revision: string }>())!
  // Emulate a same-cadence save committing between the claim and its final eligibility read.
  await env.DB.prepare(`CREATE TRIGGER test_report_schedule_edit AFTER INSERT ON saved_report_deliveries
    WHEN NEW.view_id='${view.id}' BEGIN
      UPDATE saved_report_schedules SET revision='edited' WHERE view_id=NEW.view_id AND revision='${revision}';
    END`).run()
  const sent: MailMessage[] = []
  const dispatcher = new ReportScheduleDispatcher(env.DB, { async send(message) {
    sent.push(message)
    if (sent.length === 1) await call(`/api/app/responses/${fixture.receipts[0]}`, undefined, 'DELETE')
    return { status: 'development', provider: 'development', providerMessageId: null }
  } }, origin, 'no-reply@pencil.test', null, 'local-development')

  clock('2027-02-08T09:00:00.000Z')
  const run = () => dispatcher.run(new Date())
  try {
    await run()
    expect(sent).toHaveLength(0)
    const saved = await call<ReportScheduleSettings>(path)
    expect(saved.schedule?.nextDueDate).toBe('2027-02-08')
    expect(saved.schedule?.recipients.map(recipient => recipient.lastStatus)).toEqual([null, null])
  } finally {
    await env.DB.prepare('DROP TRIGGER test_report_schedule_edit').run()
  }
  await run()
  expect(sent).toHaveLength(1)
  expect(sent[0].text).toContain('Responses: 43')
  await run()
  await run()
  expect(sent).toHaveLength(2)
  expect(sent[1].text).toContain('Responses: 42')
  expect(sent.flatMap(message => message.to).sort()).toEqual([owner.email, reviewerEmail].sort())
  expect((await call<ReportScheduleSettings>(path)).schedule?.nextDueDate).toBe('2027-02-15')
}

async function restrictRecipientsToInstalledMail() {
  vi.useFakeTimers({ toFake: ['Date'] })
  clock('2027-02-16T10:00:00.000Z')
  cookie = await login(owner.email)
  const fixture = await collectSharedReportScenario(call, 'report-schedule-mail-settings')
  const { view } = await call<SavedViewDetail>(fixture.path + '/saved-views', { name: 'Available recipients', revisionId: fixture.revisionId })
  const path = `/api/app/saved-views/${view.id}/schedule`
  const otherId = crypto.randomUUID()
  await env.DB.prepare('INSERT INTO operators(id,workspace_id,email,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .bind(otherId, owner.workspaceId, 'relay-reviewer@example.test', 'Review operator', new Date().toISOString(), new Date().toISOString()).run()
  const { operators } = await call<ReportScheduleSettings>(path)
  expect(operators.map(operator => operator.id)).toContain(otherId)

  const appOrigin = 'https://pencil.example.test'
  const bindings = { ...env, APP_ORIGIN: appOrigin, SEED_ADMIN_EMAIL: owner.email,
    PENCIL_LOCAL_DEVELOPMENT: 'false', SEED_SAMPLE_DATA: 'false' } as WorkerBindings
  const relay = { ...bindings, MAIL_PROVIDER: 'rer', MAIL_FROM: 'Pencil <reports@example.test>',
    MAIL_RELAY_URL: 'https://relay.example.test/send', MAIL_API_KEY: 'unused-test-placeholder', MAIL_RECIPIENTS: 'owner' } satisfies WorkerBindings
  // The native session came from the loopback app, which uses a different cookie name.
  const productionCookie = cookie.replace(/^[^=]+=/, '__Host-operator_session=')
  const configuredRequest = (configured: WorkerBindings, operatorId?: string) => worker.fetch(new Request(appOrigin + path, {
    headers: { Origin: appOrigin, Cookie: productionCookie, 'content-type': 'application/json', 'CF-Connecting-IP': `198.18.188.${++serial % 250}` },
    ...(operatorId ? { method: 'PUT', body: JSON.stringify({ cadence: 'weekly', operatorIds: [operatorId] }) } : {}),
  }), configured, {} as ExecutionContext)

  const settings = await configuredRequest(relay)
  expect(settings.status).toBe(200)
  expect(await settings.json()).toMatchObject({ ownerOnly: true, unavailableReason: null, operators: [{ id: owner.id }], schedule: null })
  expect((await configuredRequest(relay, otherId)).status).toBe(400)
  const off = { ...bindings, MAIL_PROVIDER: 'none' } satisfies WorkerBindings
  expect(await (await configuredRequest(off)).json()).toMatchObject({ unavailableReason: 'Email is turned off for this installation.', schedule: null })
  expect((await configuredRequest(off, owner.id)).status).toBe(400)
  expect((await configuredRequest(relay, owner.id)).status).toBe(200)
  await call(path, undefined, 'DELETE')
}

contract('RSLT-011', 'scheduled reports deliver the shared disclosure projection twice, inside local hours and without duplicates or identities', async () => {
  try { await sendScheduledReports() } finally { resetScheduleState() }
  try { await stopMailForDepartedRecipients() } finally { resetScheduleState() }
  try { await refreshReportsAfterErasure() } finally { resetScheduleState() }
  try { await restrictRecipientsToInstalledMail() } finally { resetScheduleState() }
}, 120_000)
