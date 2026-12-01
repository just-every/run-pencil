import { applyD1Migrations, createScheduledController, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect, vi } from 'vitest'
import worker from '../../src/core/app/worker'
import type { WorkerBindings } from '../../src/core/app/environment'
import type { BuilderDraft } from '../../src/core/app/api'
import { SurveySchedules } from '../../src/core/features/distribution/surveySchedules'
import { sendSurveyNotices } from '../../src/core/features/distribution/surveyNotices'
import type { MailSender } from '../../src/base/operator-auth/index.mjs'
import type { TrendReport } from '../../src/core/features/reporting'
import { contract } from '../../src/test/contract'
import { analysisHttp } from './analysis-fixture'
import { matureLoad } from './load-time-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))
function resetRecurringState() { vi.restoreAllMocks(); vi.useRealTimers() }
const clock = (at: string) => vi.setSystemTime(new Date(at))
const tick = () => worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: '* * * * *' }), {
  ...env, APP_ORIGIN: 'http://localhost', AI_ENABLED:'false',
} as WorkerBindings)
type Fixture = Awaited<ReturnType<typeof analysisHttp>>
type SurveyList = Awaited<ReturnType<SurveySchedules['list']>>
type Created = Awaited<ReturnType<SurveySchedules['create']>>
type Session = { sessionId: string; sessionToken: string; loadTime: string; revisionId: string }
type Mail = { deliveryId: string; text: string; to: string[] }

async function call<T>(fixture: Fixture, path: string, body?: unknown, method?: string): Promise<T> {
  const response = await fixture.call(path, body, method)
  expect(response.ok, path).toBe(true)
  return response.status === 204 ? undefined as T : response.json<T>()
}
async function fixture(label: string, zone: string) {
  const f = await analysisHttp({ AI_ENABLED: 'false' }, label, true)
  await call(f, '/api/app/workspace', { timeZone: zone, sendingWindowStart: '09:00', sendingWindowEnd: '17:00' }, 'PUT')
  // Keep the fixture signed in across calendar jumps. Respondent sessions and timed claims use their usual expiry.
  await env.DB.prepare('UPDATE oa_sessions SET expires_at=? WHERE operator_id=?').bind(Date.now()+200*86_400_000,f.operatorId).run()
  return f
}
const flowPath = (f: Fixture) => `/api/app/flows/${f.flowId}`
const surveyPath = (f: Fixture) => flowPath(f) + '/surveys'
const publicPath = (f: Fixture) => `/api/public/flows/${f.slug}`
const surveys = (f: Fixture) => call<SurveyList>(f,surveyPath(f))
async function publish(f: Fixture) {
  const draft = await call<BuilderDraft>(f,flowPath(f)+'/draft')
  await call(f,flowPath(f)+'/publish',{expectedVersion:draft.flow.draftVersion})
  return (await call<{revision:{id:string}}>(f,flowPath(f)+'/results')).revision.id
}
async function respond(f: Fixture, score: number, credentials: { invitationToken: string } | { collectorKey: string }, revisionId: string) {
  const session = await call<Session>(f,publicPath(f)+'/sessions',{deviceClass:'desktop',source:'direct',...credentials})
  expect(session.revisionId).toBe(revisionId)
  await matureLoad(session)
  const receipt = await call<{responseId:string;disposition:string}>(f,publicPath(f)+'/responses',{
    ...session,...('invitationToken' in credentials ? credentials : {}),idempotencyKey:'survey-proof-'+session.sessionId,
    answers:[{stepId:f.questions.score,value:score}],
  })
  expect(receipt.disposition).toBe('released')
  return receipt.responseId
}
async function captured() {
  const rows = await env.DB.prepare(`SELECT message FROM rer_mail_development_outbox
    WHERE json_extract(message,'$.deliveryId') GLOB 'survey-notice:*' OR json_extract(message,'$.deliveryId') GLOB 'invitation:*'`).all<{message:string}>()
  return rows.results.map(row => JSON.parse(row.message) as Mail)
}
function trends(f: Fixture, from: string, to: string) {
  return call<TrendReport>(f,`${flowPath(f)}/trends?`+new URLSearchParams({stepId:f.questions.score!,metric:'score',unit:'occurrence',minimum:'1',from,to}))
}

async function launchMonthlySurveys() {
  vi.useFakeTimers({toFake:['Date']})
  clock('2027-01-28T13:00:00.000Z')
  const f = await fixture('recurring-email','America/New_York')
  const outsider = await fixture('recurring-outsider','UTC')
  const contact = await call<{id:string}>(f,'/api/app/distribution/contacts',{name:'Recurring proof recipient',email:'repeat@example.test',fields:{}})
  const segmentInput = {name:'Recurring proof segment',rules:[{field:'emailDomain',operator:'is',value:'example.test'}]}
  const segment = await call<{id:string}>(f,'/api/app/distribution/segments',segmentInput)
  const otherSegment = await call<{id:string}>(outsider,'/api/app/distribution/segments',segmentInput)
  const input = { name:'Monthly relationship survey', cadence:'monthly', channel:'email', firstLocal:'2027-01-31T09:15', segmentId:segment.id }
  expect((await f.call(surveyPath(f),{...input,segmentId:otherSegment.id})).status).toBe(404)
  const plan = await call<Created>(f,surveyPath(f),input)
  expect(plan).toMatchObject({ dueAt:'2027-01-31T14:15:00.000Z', zone:'America/New_York' })
  expect((await outsider.call(surveyPath(f))).status).toBe(404)
  expect((await outsider.call(`${surveyPath(f)}/occurrences/${plan.occurrenceId}/skip`,{})).status).toBe(404)

  clock('2027-01-30T14:14:00.000Z'); await tick()
  expect(await captured()).toHaveLength(0)
  clock('2027-01-30T14:15:00.000Z'); await Promise.all([tick(),tick()])
  const [notice] = await captured()
  expect(await captured()).toHaveLength(1)
  expect(notice).toMatchObject({deliveryId:'survey-notice:'+plan.occurrenceId,to:[`${f.operatorId}@operators.example.test`]})
  expect(notice.text).toContain('America/New_York')
  expect(notice.text).toContain('/builder?panel=share')

  const invitation = async (index: number, revisionId: string) => {
    const mail = (await captured()).filter(message => message.to.includes('repeat@example.test'))
    expect(mail).toHaveLength(1)
    const token = mail.find(message => message.deliveryId === invites[index])?.text.match(/\/i\/([a-f0-9]{64})/)?.[1]
    expect(!!token).toBe(true)
    const opened = await call<{revision:{id:string}}>(f,`/api/public/invitations/${token}`)
    expect(opened.revision.id).toBe(revisionId)
    return token!
  }
  const invites: string[] = []
  async function advance(at: string, expectedRevision: string, interrupt = false) {
    const scheduled = (await surveys(f)).occurrences.find(row => row.dueAt === at)!
    if (scheduled.noticeState === 'pending') {
      clock(new Date(Date.parse(at)-86_400_000).toISOString()); await Promise.all([tick(),tick()])
      const notices = (await captured()).filter(message => message.deliveryId === 'survey-notice:' + scheduled.occurrenceId)
      expect(notices).toHaveLength(1)
    }
    clock(at)
    if (interrupt) {
      const interruption = vi.spyOn(SurveySchedules.prototype,'finish').mockRejectedValueOnce(new Error('Synthetic interruption after queuing'))
      await expect(tick()).rejects.toThrow('Synthetic interruption after queuing')
      interruption.mockRestore()
      expect((await surveys(f)).occurrences.find(row=>row.occurrenceId===scheduled.occurrenceId)?.state).toBe('launching')
    }
    await Promise.all([tick(),tick()]); await tick()
    const state = await surveys(f)
    const run = state.occurrences.find(row => row.dueAt === at)!
    expect(run).toMatchObject({state:'launched',revisionId:expectedRevision,publicPath:null})
    expect((await f.call(flowPath(f)+`/collectors/${run.collectorId}/qr`)).status).toBe(400)
    const delivery = await env.DB.prepare(`SELECT d.idempotency_key AS key,d.attempts,d.status FROM mail_deliveries d
      JOIN invitation_participants p ON p.id=d.participant_id JOIN invitation_launch_collector lc ON lc.launch_id=p.launch_id
      WHERE lc.collector_id=? AND p.recipient_contact_id=? AND d.kind='invitation'`).bind(run.collectorId,contact.id).all<{key:string;attempts:number;status:string}>()
    expect(delivery.results).toHaveLength(1)
    expect(delivery.results[0]).toMatchObject({attempts:1,status:'sent'})
    invites.push(delivery.results[0].key)
    return invitation(invites.length-1,expectedRevision)
  }

  const firstToken = await advance('2027-01-31T14:15:00.000Z',f.revisionId)
  const next = (await surveys(f)).occurrences.find(row => row.state === 'scheduled')!
  expect(next.dueAt).toBe('2027-02-28T14:15:00.000Z')
  await call(f,`${surveyPath(f)}/occurrences/${next.occurrenceId}/skip`,{})
  clock('2027-02-27T14:15:00.000Z'); await tick()
  expect(await captured()).toHaveLength(0)
  clock(next.dueAt); await tick(); await tick()
  expect(await captured()).toHaveLength(0)
  expect((await surveys(f)).occurrences.find(row => row.occurrenceId===next.occurrenceId)).toMatchObject({
    state:'skipped',noticeState:'cancelled',collectorId:null,revisionId:null,
  })

  const revision2 = await publish(f)
  expect(revision2).not.toBe(f.revisionId)
  // Answer the January survey after the February republish and after its calendar month.
  await respond(f,10,{invitationToken:firstToken},f.revisionId)
  const secondToken = await advance('2027-03-31T13:15:00.000Z',revision2,true)
  await respond(f,2,{invitationToken:secondToken},revision2)
  const thirdToken = await advance('2027-04-30T13:15:00.000Z',revision2)
  await respond(f,8,{invitationToken:thirdToken},revision2)
  expect(new Set(invites).size).toBe(3)
  const series = await trends(f,'2027-01-01','2027-05-01')
  expect(series.periods.map(point => [point.start,point.occurrence?.revisionId,point.revisions[0]?.revisionId,point.denominator,point.value])).toEqual([
    ['2027-01-31',f.revisionId,f.revisionId,1,100],
    ['2027-03-31',revision2,revision2,1,-100],
    ['2027-04-30',revision2,revision2,1,0],
  ])
  await env.DB.prepare("UPDATE oa_operators SET role='owner' WHERE id=?").bind(f.operatorId).run()
  const privacy = await call<{invitations: Array<{contactId: string}>}>(f,'/api/app/privacy/export',{identifier:'repeat@example.test'})
  expect(privacy.invitations.map(invitation => invitation.contactId)).toEqual([contact.id, contact.id, contact.id])
  const optedOut = (await captured()).find(message => message.deliveryId === invites[2])?.text.match(/\/optout\/([a-f0-9]{64})/)?.[1]
  expect(!!optedOut).toBe(true)
  await call(f,'/api/public/optout',{token:optedOut})
  clock('2027-05-31T13:15:00.000Z'); await tick()
  expect((await captured()).filter(message=>message.to.includes('repeat@example.test'))).toHaveLength(0)
  await call(f,`${surveyPath(f)}/${plan.id}/stop`,{})
  const erased = await call<{counts:{participants:number;responses:number}}>(f,`/api/app/distribution/contacts/${contact.id}/erase`,{confirm:true})
  expect(erased.counts).toMatchObject({participants:3,responses:3})
  expect((await trends(f,'2027-01-01','2027-05-01')).periods.map(point=>point.denominator)).toEqual([0,0,0])
}

async function launchWeeklyAndCronSurveys() {
  vi.useFakeTimers({toFake:['Date']})
  clock('2028-03-10T12:00:00.000Z')
  const f = await fixture('recurring-public','America/New_York')
  const base = {name:'Public survey', channel:'public', firstLocal:'2028-03-11T12:00', cadence:'weekly'}
  const plan = await call<Created>(f,surveyPath(f),base)
  expect(plan.dueAt).toBe('2028-03-11T17:00:00.000Z')
  const cron = await call<Created>(f,surveyPath(f),{...base,name:'Sunday cron',cadence:'cron',cron:'30 2 * * 0'})
  expect(cron.dueAt).toBe('2028-03-12T07:00:00.000Z')
  expect((await f.call(surveyPath(f),{...base,cadence:'cron',cron:'0 12 31 2 *'})).status).toBe(400)
  const quarterly = await call<Created>(f,surveyPath(f),{...base,name:'Quarterly survey',cadence:'quarterly',firstLocal:'2028-03-31T12:00'})
  await call(f,`${surveyPath(f)}/occurrences/${quarterly.occurrenceId}/skip`,{})
  expect((await surveys(f)).occurrences.find(row=>row.scheduleId===quarterly.id && row.state==='scheduled')?.dueAt)
    .toBe('2028-06-30T16:00:00.000Z')

  clock(plan.dueAt); await tick(); await tick()
  const first = (await surveys(f)).occurrences.find(row=>row.occurrenceId===plan.occurrenceId)!
  expect(first).toMatchObject({state:'launched',revisionId:f.revisionId})
  expect(first.publicPath).toMatch(/^\/f\/[^?]+\?collector=[a-f0-9]{32}$/)
  const qr = flowPath(f) + `/collectors/${first.collectorId}/qr`
  const svg = await f.call(qr+'?format=svg')
  expect(svg.status).toBe(200)
  expect(await svg.text()).toContain(first.publicPath)
  const png = await f.call(qr+'?format=png')
  expect(png.status).toBe(200)
  expect(png.headers.get('Content-Type')).toBe('image/png')
  const contact = await call<{id:string}>(f,'/api/app/distribution/contacts',{name:'Manual invitation',email:'manual@example.test',fields:{}})
  expect((await f.call(flowPath(f)+'/distribution',{
    contactIds:[contact.id],collectorId:first.collectorId,commandKey:'manual-invitation-from-run',
  })).status).toBe(400)
  clock(cron.dueAt); await tick()
  const revision2 = await publish(f)
  const next = (await surveys(f)).occurrences.find(row=>row.scheduleId===plan.id && row.state==='scheduled')!
  expect(next.dueAt).toBe('2028-03-18T16:00:00.000Z')
  clock(next.dueAt); await tick()
  const second = (await surveys(f)).occurrences.find(row=>row.occurrenceId===next.occurrenceId)!
  expect(second.publicPath).toBeTruthy()
  expect(second.publicPath === first.publicPath).toBe(false)
  expect(second.revisionId).toBe(revision2)

  for (const [run,score] of [[first,10],[second,4]] as const) {
    const query = new URL(run.publicPath!,'http://localhost').search
    const collectorKey = new URLSearchParams(query).get('collector')!
    const preview = await f.services.previews.document(f.slug, `/f/${f.slug}`, query)
    expect(preview).toMatchObject({indexable:false})
    expect(preview?.imageUrl).toContain(`/${run.revisionId}/image`)
    expect((await call<{revision:{id:string}}>(f,publicPath(f)+query)).revision.id).toBe(run.revisionId)
    await call(f,publicPath(f)+'/views',{revisionId:run.revisionId,source:'direct',collectorKey})
    await respond(f,score,{collectorKey},run.revisionId!)
  }
  expect((await call<{revision:{id:string}}>(f,publicPath(f))).revision.id).toBe(revision2)
  const series = await trends(f,'2028-03-11','2028-03-19')
  expect(series.periods.filter(point=>point.occurrence?.name===base.name).map(point=>[point.denominator,point.value])).toEqual([[1,100],[1,-100]])
}

async function retryAdvanceNotice() {
  vi.useFakeTimers({toFake:['Date']})
  clock('2028-04-01T12:00:00.000Z')
  const f = await fixture('survey-notice-retry','America/New_York')
  const plan = await call<Created>(f,surveyPath(f),{
    name:'Morning survey',channel:'public',cadence:'weekly',firstLocal:'2028-04-03T08:00',
  })
  const send = vi.fn<MailSender['send']>()
    .mockResolvedValueOnce({provider:'sendgrid',status:'rate_limited',providerMessageId:null,code:'RATE_LIMITED'})
    .mockResolvedValueOnce({provider:'sendgrid',status:'accepted',providerMessageId:null})
  const run = (now: string) => sendSurveyNotices(env.DB,{sender:{send},from:'sender@example.test',origin:'http://localhost'},now)
  const due = '2028-04-02T12:00:00.000Z'
  const opens = '2028-04-02T13:00:00.000Z'
  const retry = '2028-04-02T13:01:00.000Z'
  await run(due)
  expect(send).not.toHaveBeenCalled()
  await Promise.all([run(opens),run(opens)])
  expect(send).toHaveBeenCalledTimes(1)
  await run(opens)
  expect(send).toHaveBeenCalledTimes(1)
  await Promise.all([run(retry),run(retry)])
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls.map(([message]) => message.deliveryId)).toEqual(Array(2).fill('survey-notice:'+plan.occurrenceId))
  expect((await surveys(f)).occurrences.find(row=>row.occurrenceId===plan.occurrenceId)?.noticeState).toBe('sent')
}

contract(['DIST-016', 'RSLT-007', 'BASE-OPS-003'], 'monthly segment surveys pin three launches across republishing, skip one occurrence and send once on replay', async () => {
  try { await launchMonthlySurveys() } finally { resetRecurringState() }
  try { await launchWeeklyAndCronSurveys() } finally { resetRecurringState() }
  try { await retryAdvanceNotice() } finally { resetRecurringState() }
}, 150_000)
