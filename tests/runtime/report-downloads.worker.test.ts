import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft } from '../../src/core/app/api'
import type { SavedView, SavedViewDefinition, SavedViewDetail } from '../../src/core/features/reporting/savedModel'
import { showsSharedChart } from '../../src/core/features/reporting/savedModel'
import { collectSharedReportScenario } from '../shared-report-scenario'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { developmentInbox } from '../helpers/development-outbox'
import { analysisHttp } from './analysis-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
let cookie = ''
let serial = 0
const request = (path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST', session = cookie) =>
  SELF.fetch(`http://localhost${path}`, {
    method, redirect: 'manual',
    headers: { Host: 'localhost', Origin: 'http://localhost', Cookie: session, 'content-type': 'application/json', 'CF-Connecting-IP': `198.19.211.${++serial % 250}` },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
async function call<T>(path: string, data?: unknown, method?: string) {
  const response = await request(path, data, method)
  expect(response.ok, response.ok ? path : await response.text()).toBe(true)
  return response.status === 204 ? undefined as T : response.json<T>()
}
beforeAll(async () => {
  await applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__)
  await call('/health')
  const { email } = (await env.DB.prepare('SELECT email FROM operators ORDER BY created_at,id LIMIT 1').first<{ email: string }>())!
  await call('/auth/magic-link', { email })
  const inbox = await developmentInbox(path => SELF.fetch('http://localhost' + path, { headers: { Host: 'localhost', ...devKeyHeaders } }), email)
  const login = await request('/auth/confirm', { token: inbox.messages[0].magicLinkToken })
  expect(login.status).toBe(303)
  cookie = login.headers.get('set-cookie')!.split(';')[0]
})

const mime = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
type Format = keyof typeof mime
type PagedFile = { pages: Array<{ text: string; shapes: number }>; titleRendered?: boolean }
type Workbook = { sheets: Array<{ rows: unknown[][]; charts: number }>; printTitles: string[] }
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()

async function readFile<T>(format: Format, route: string, definition?: SavedViewDefinition, allRevisions = false) {
  const response = await request(`${route}?format=${format}${allRevisions ? '&allRevisions=true' : ''}`, definition)
  expect(response.status, response.ok ? format : await response.text()).toBe(200)
  expect(response.headers.get('content-type')).toBe(mime[format])
  expect(response.headers.get('content-disposition')).toMatch(new RegExp(`^attachment; filename="pencil-report[^"]*\\.${format}"$`))
  expect(response.headers.get('cache-control')).toBe('no-store')
  const origin = (env as unknown as { EXPORT_READER_ORIGIN: string }).EXPORT_READER_ORIGIN
  const decoded = await fetch(`${origin}/report/${format}`, { method: 'POST', body: await response.arrayBuffer() })
  expect(decoded.status, decoded.ok ? format : await decoded.text()).toBe(200)
  return decoded.json<T>()
}

contract('RSLT-010', 'report attachments carry the saved filters, chart counts, denominators and disclosure decisions in PDF, PowerPoint and Excel', async () => {
  const policies = { autorunEnabled: true, autorunMinimum: 5, selection: 'highest-impact', disclosureThreshold: 5 }
  await call('/api/app/analysis/policies', policies, 'PUT')
  const scenario = await collectSharedReportScenario(call, 'report-download-disclosure', true)
  const definition = {
    name: 'Renewal study 日本語',
    revisionId: scenario.revisionId,
    filter: { source: 'direct' as const, search: scenario.excerpt, answerStepId: `hidden:${scenario.identityFieldId}`, answerValue: JSON.stringify(scenario.identityValue) },
    cohorts: [{ id: 'main-campaign', name: 'Campaign cohort', filter: { collectorId: scenario.subsetCollectorId } }],
    charts: [scenario.planId, scenario.renewalId, scenario.multiId, scenario.matrixId!],
    crosstabs: [
      { id: 'plan-renewal', rows: `question:${scenario.planId}`, columns: `question:${scenario.renewalId}` },
      { id: 'interests-renewal', rows: `question:${scenario.multiId}`, columns: `question:${scenario.renewalId}` },
      { id: 'private-field', rows: `hidden:${scenario.identityFieldId}`, columns: `question:${scenario.renewalId}` },
      { id: 'rare-field', rows: `hidden:${scenario.observedFieldId}`, columns: `question:${scenario.renewalId}` },
    ],
  }
  const saved = await call<SavedViewDetail>(scenario.path + '/saved-views', definition)
  const path = `/api/app/saved-views/${saved.view.id}`
  await call('/api/app/analysis/policies', { ...policies, disclosureThreshold: 1 }, 'PUT')
  const { report } = await call<SavedViewDetail>(path)
  expect(report).toEqual(saved.report)
  expect(report.threshold).toBe(5)
  const [selection, comparison] = report.cohorts
  expect(selection.responseCount).toBe(43)
  expect(selection.filters).toContain('Source · Direct link')
  expect(selection.filters).toContain('Response search · Term withheld')
  expect(selection.filters).toContain('Hidden-field filter · Field and value withheld')
  expect(comparison.filters).toContain('Collector · Main campaign')
  expect(comparison).toMatchObject({ responseCount: 40, breakdownWithheld: true, questions: [], crosstabs: [] })
  const plan = selection.questions.find(question => question.id === scenario.planId)!
  expect(plan.answered).toBe(43)
  expect(plan.distribution).toContainEqual({ label: 'Scale', count: 8 })
  const chartQuestions = selection.questions.filter(question => showsSharedChart(report, question))
  expect(chartQuestions.filter(question => question.questionType === 'matrix').map(question => question.prompt)).toEqual(['Support experience: Speed', 'Support experience: Quality'])
  const [withheld, visible] = selection.crosstabs
  expect(withheld).toMatchObject({ withheld: true, reason: expect.stringContaining('recoverable') })
  expect(visible).toMatchObject({ withheld: false })
  if (!withheld.withheld || visible.withheld) throw new Error('Expected one recoverable and one safe crosstab.')
  expect(visible.table.cells[0][0]).toMatchObject({ count: 23, rowShare: { denominator: 43 }, columnShare: { denominator: 23 } })
  const hidden = [...scenario.receipts, scenario.identityFieldId, scenario.identityValue, scenario.rareValue, scenario.excerpt, 'account_reference', 'Scale / Renew']

  for (const format of ['pdf', 'pptx'] as const) {
    const { pages, titleRendered } = await readFile<PagedFile>(format, path + '/download')
    if (format === 'pdf') expect(titleRendered).toBe(true)
    const mainPages = pages.filter(page => page.text.includes(selection.name))
    expect(mainPages.length).toBeGreaterThan(1)
    for (const page of pages) {
      const text = normalize(page.text)
      const cohort = text.includes(comparison.name) ? comparison : selection
      expect(text).toContain(report.name)
      expect(text).toContain(`Responses · ${cohort.responseCount}`)
      expect(text).toContain(report.cutoff)
      for (const filter of cohort.filters) expect(text).toContain(filter)
    }
    const text = normalize(pages.map(page => page.text).join(' '))
    expect(mainPages.some(page => page.shapes > 0)).toBe(true)
    for (const question of chartQuestions) {
      expect(text).toContain(question.prompt)
      for (const bucket of question.distribution) expect(text).toContain(`${bucket.label} · ${bucket.count} of ${question.answered} answers`)
    }
    expect(text).toContain('Guides / Renew · 23 · Row 23 of 43 · Column 23 of 23')
    expect(text).toContain(withheld.reason)
    expect(text).toContain(comparison.reason!)
    expect(text).toContain(report.protectionNotice)
    const withheldPage = pages.find(page => page.text.includes(comparison.name))!
    expect(withheldPage.shapes).toBe(0)
    expect(withheldPage.text).not.toMatch(/Scale|Guides|Crosstab total/)
    for (const value of hidden) expect(text).not.toContain(value)
  }

  const workbook = await readFile<Workbook>('xlsx', path + '/download')
  expect(workbook.sheets).toHaveLength(2)
  const [main, nested] = workbook.sheets
  expect(main.charts).toBeGreaterThan(0)
  expect(nested.charts).toBe(0)
  for (const [index, { rows }] of workbook.sheets.entries()) {
    const cohort = report.cohorts[index]
    expect(rows[0][0]).toBe(report.name)
    expect(rows[1][0]).toBe(cohort.name)
    expect(rows[2].slice(0, 2)).toEqual(['Responses', cohort.responseCount])
    expect(rows[3][0]).toContain(report.cutoff)
    for (const filter of cohort.filters) expect(JSON.stringify(rows)).toContain(filter)
    expect(workbook.printTitles[index]).toBe(`'Cohort ${index + 1}'!$1:$${6 + cohort.filters.length}`)
  }
  expect(main.rows).toContainEqual(['Scale', 8, 43, null, 8 / 43])
  expect(main.rows).toContainEqual(['Guides / Renew', 23, 43, 23, null])
  expect(main.rows.map(row => row[0])).toContain('Support experience: Speed')
  expect(main.rows.map(row => row[0])).not.toContain('Additional comments')
  expect(main.rows.map(row => row[0])).toContain(withheld.reason)
  expect(nested.rows.map(row => row[0])).toContain(comparison.reason)
  expect(nested.rows.map(row => row[0])).not.toContain('Scale')
  for (const value of hidden) expect(JSON.stringify(workbook)).not.toContain(value)

  const current: SavedViewDefinition = { ...definition, filter: { answerStepId: scenario.planId, answerValue: scenario.scaleId }, cohorts: [], crosstabs: [] }
  const exported = await readFile<Workbook>('xlsx', scenario.path + '/report-download', current)
  expect(exported.sheets[0].rows[2].slice(0, 2)).toEqual(['Responses', 8])
  expect(exported.sheets[0].rows.map(row => row[0])).toContain('Answer on Plan · Scale')
  let draft = await call<BuilderDraft>(scenario.path + '/draft')
  await call(scenario.path + '/draft/steps', { expectedVersion: draft.flow.draftVersion, step: { kind: 'question', questionType: 'yes_no', required: false, prompt: 'New question' } })
  draft = await call<BuilderDraft>(scenario.path + '/draft')
  const latest = await call<{ revision: { id: string } }>(scenario.path + '/publish', { expectedVersion: draft.flow.draftVersion })
  const combined = await readFile<Workbook>('xlsx', scenario.path + '/report-download', { ...current, revisionId: latest.revision.id }, true)
  expect(combined.sheets.map(sheet => sheet.rows[2].slice(0, 2))).toEqual([['Responses', 0], ['Responses', 8]])
  expect(combined.sheets.map(sheet => sheet.rows[5][0])).toEqual(['Filters · Revision 2', 'Filters · Revision 1'])
  const latestOnly = await readFile<Workbook>('xlsx', scenario.path + '/report-download', {
    ...current, revisionId: latest.revision.id, charts: [draft.steps.find(step => step.prompt === 'New question')!.id],
  }, true)
  expect(latestOnly.sheets[1].rows.map(row => row[0])).not.toContain('Plan')
  expect((await call<SavedView[]>(scenario.path + '/saved-views')).map(view => view.id)).toEqual([saved.view.id])
  expect((await request(path + '/download?format=docx')).status).toBe(400)
  expect((await request(path + '/download?format=pdf', undefined, 'GET', '')).status).toBe(401)
  const foreign = await analysisHttp({ AI_ENABLED: 'false' }, 'other-report-workspace')
  expect((await foreign.call(path + '/download?format=xlsx')).status).toBe(404)
  expect((await foreign.call(scenario.path + '/report-download?format=xlsx', current)).status).toBe(404)
}, 120_000)
