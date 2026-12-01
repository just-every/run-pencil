import { collectScoreTrendScenario, type ScenarioCall } from '../results-scenario'
import type { SavedDashboard, SavedViewDetail } from '../../src/core/features/reporting'
import { appHeaders } from './api-headers'
import { operatorEmail } from './auth-identity'
import { contract } from './contract'
import { expect, openMailLink } from './fixtures'

contract('PROG-003', 'a program dashboard opens a live CSAT scorecard from its saved view', async ({ page }, info) => {
  const email = operatorEmail()
  await page.goto('/signin')
  await page.getByLabel('Operator email').fill(email)
  await page.getByRole('button', { name: /Send.*link/i }).click()
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your flows' })).toBeVisible()

  let serial = 0
  const call: ScenarioCall = async <T,>(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST') => {
    const response = await page.request.fetch(path, {
      method, headers: { ...appHeaders, 'CF-Connecting-IP': `198.18.223.${++serial % 250}` }, ...(data === undefined ? {} : { data }),
    })
    expect(response.ok(), `${path} returned ${response.status()}`).toBe(true)
    return response.status() === 204 ? undefined as T : await response.json() as T
  }
  const fixtureId = `${info.project.name}-${Date.now()}`
  const { flow, questions } = await collectScoreTrendScenario(call, `scorecards-${fixtureId}`)
  const { view } = await call<SavedViewDetail>(`/api/app/flows/${flow.id}/saved-views`, { name: 'Workshop feedback', revisionId: questions[0].revisionId })
  const dashboardName = `Workshop experience ${fixtureId}`
  await call<SavedDashboard>('/api/app/report-dashboards', { name: dashboardName, scope: 'program', viewIds: [view.id] })
  const { policies } = await call<{ policies: Record<string, unknown> }>('/api/app/analysis')
  await call('/api/app/analysis/policies', { ...policies, disclosureThreshold: 4 }, 'PUT')
  try {
    await page.goto(`/app/flows/${flow.id}/results`)
    await page.getByText('Saved views and dashboards', { exact: true }).click()
    await page.getByText('Arrange a dashboard', { exact: true }).click()
    await page.getByRole('button', { name: dashboardName, exact: true }).click()
    const scorecard = page.getByRole('region', { name: 'Program scorecards' })
    await expect(scorecard.getByLabel('Scorecard question')).toContainText('CSAT · How satisfied were you?')
    await expect(scorecard.getByLabel('Scorecard period')).toHaveValue('week')
    await scorecard.getByLabel('Break down by').selectOption('channel')
    await scorecard.getByRole('button', { name: 'Show scorecard' }).click()
    const breakdown = scorecard.getByRole('region', { name: 'Scorecard breakdown' })
    await expect(breakdown.getByRole('row', { name: /^web/ })).toContainText('50%')
    const periods = scorecard.getByRole('region', { name: 'Scorecard period values' })
    await expect(periods.getByRole('cell', { name: '±49 pp', exact: true })).toBeVisible()
    await periods.getByText('Score distribution', { exact: true }).click()
    await expect(periods.getByText('Score 5 · 1 (25%)', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally {
    await call('/api/app/analysis/policies', policies, 'PUT')
  }
})
