import { signInEmptyWorkspace } from './authoring-helpers'
import { appHeaders } from './api-headers'
import { contract } from './contract'
import { expect, openMailLink } from './fixtures'
import { collectSharedReportScenario } from '../shared-report-scenario'
import type { ScenarioCall } from '../results-scenario'

contract('ROLE-001', 'owner assigns roles, analyst reads results without publishing controls, and viewer sees protected aggregates', async ({ page, browser }, info) => {
  info.setTimeout(90_000)
  const teammateEmail = `role-journey-${info.project.name}-${info.retry}@example.test`
  await signInEmptyWorkspace(page)
  let serial = 0
  const call: ScenarioCall = async <T,>(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST'): Promise<T> => {
    const response = await page.request.fetch(path, { method, headers: { ...appHeaders, 'CF-Connecting-IP': `198.18.171.${++serial % 250}` }, ...(data === undefined ? {} : { data }) })
    expect(response.ok(), path).toBe(true)
    return response.status() === 204 ? undefined as T : response.json()
  }
  const scenario = await collectSharedReportScenario(call, `roles-journey-${info.project.name}-${info.retry}`)
  await call('/api/app/analysis/policies', { autorunEnabled: false, autorunMinimum: 5, disclosureThreshold: 5, selection: 'highest-impact' }, 'PUT')
  await call(scenario.path + '/saved-views', {
    name: 'Renewal by plan', revisionId: scenario.revisionId, filter: {},
    cohorts: [{ id: 'main', name: 'Main campaign', filter: { collectorId: scenario.subsetCollectorId } }],
    crosstabs: [{ id: 'renewal', rows: `question:${scenario.planId}`, columns: `question:${scenario.renewalId}` }], charts: [],
  })
  await page.goto('/app/settings')
  const access = page.getByRole('region', { name: 'Operator access' })
  await access.getByLabel('Name', { exact: true }).fill('Research colleague')
  await access.getByLabel('Email', { exact: true }).fill(teammateEmail)
  await access.getByRole('combobox', { name: 'Role', exact: true }).selectOption('editor')
  await access.getByRole('button', { name: 'Invite operator' }).click()
  await expect(access.getByRole('status')).toContainText('Operator invited')
  await expect(access.getByText('Only Owner')).toBeVisible()

  const teammate = access.getByRole('article', { name: teammateEmail })
  const role = teammate.getByRole('combobox', { name: 'Role for Research colleague' })
  await expect(role.locator('option')).toHaveText(['Owner', 'Admin', 'Editor', 'Analyst', 'Viewer'])
  await role.selectOption('analyst')
  await expect(access.getByRole('status')).toContainText('Research colleague is now Analyst')
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL, viewport: page.viewportSize(),
    isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch,
  })
  try {
    const colleague = await context.newPage()
    await openMailLink(colleague, teammateEmail)
    await colleague.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(colleague).toHaveURL(/\/app\/?$/)

    const resultsPath = `/app/flows/${scenario.flow.id}/results`
    await colleague.goto(resultsPath)
    await expect(colleague.getByRole('heading', { name: 'Plan renewal study' })).toBeVisible()
    await expect(colleague.getByRole('region', { name: 'Answers', exact: true })).toBeVisible()
    await expect(colleague.getByRole('link', { name: 'Builder', exact: true })).toHaveCount(0)
    await expect(colleague.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0)
    await expect(colleague.getByRole('link', { name: 'Submission inbox' })).toHaveCount(0)
    expect((await colleague.goto(`/app/flows/${scenario.flow.id}/builder`))?.status()).toBe(403)
    await expect(colleague.getByText('Your workspace role does not have permission to edit flows.')).toBeVisible()
    expect((await colleague.goto(`/app/flows/${scenario.flow.id}/inbox`))?.status()).toBe(403)

    await role.selectOption('viewer')
    await expect(access.getByRole('status')).toContainText('Research colleague is now Viewer')

    await colleague.goto(resultsPath)
    await expect(colleague.getByRole('heading', { name: 'Aggregate results' })).toBeVisible()
    await colleague.getByRole('combobox', { name: 'Report' }).selectOption({ label: 'Renewal by plan' })
    await expect(colleague.getByText(/A suppressed cell would be recoverable/)).toBeVisible()
    await expect(colleague.getByText(/subset cohort differs/)).toBeVisible()
    await expect(colleague.getByRole('region', { name: 'Plan', exact: true }).getByText('8 of 43 answers')).toBeVisible()
    await expect(colleague.getByText(scenario.excerpt)).toHaveCount(0)
    await expect(colleague.getByRole('link', { name: 'Submission inbox' })).toHaveCount(0)
    await expect(colleague.getByRole('button', { name: /Export/ })).toHaveCount(0)
    expect((await colleague.request.get(scenario.path + '/ledger')).status()).toBe(403)
    expect((await colleague.request.get(scenario.path + '/responses/export/start?format=json')).status()).toBe(403)
    expect((await colleague.goto(`/app/flows/${scenario.flow.id}/inbox`))?.status()).toBe(403)
  } finally {
    await context.close()
  }
})
