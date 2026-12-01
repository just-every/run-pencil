import type { BuilderDraft } from '../../src/core/app/api'
import type { ReportScheduleSettings, SavedViewDetail } from '../../src/core/features/reporting'
import { appHeaders } from './api-headers'
import { operatorEmail } from './auth-identity'
import { contract } from './contract'
import { expect, openMailLink } from './fixtures'

contract('RSLT-011', 'operators schedule and pause report email and sign in through the saved-view link', async ({ page }, info) => {
  const email = operatorEmail()
  const call = async <T,>(path: string, data?: unknown): Promise<T> => {
    const response = await page.request.fetch(path, { method: data === undefined ? 'GET' : 'POST', headers: appHeaders, data })
    expect(response.ok(), path).toBe(true)
    return response.json() as Promise<T>
  }
  await call('/auth/magic-link', { email })
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  const flow = await call<{ id: string }>('/api/app/flows', { title: 'Report email setup', slug: `report-email-${info.project.name}-${Date.now()}` })
  const root = `/api/app/flows/${flow.id}`
  for (const step of [{ kind: 'question', questionType: 'short_text', prompt: 'Feedback', required: true }, { kind: 'completion', questionType: null, prompt: 'Thanks' }]) {
    const draft = await call<BuilderDraft>(root + '/draft')
    await call(root + '/draft/steps', { expectedVersion: draft.flow.draftVersion, step })
  }
  const draft = await call<BuilderDraft>(root + '/draft')
  const { revision } = await call<{ revision: { id: string } }>(root + '/publish', { expectedVersion: draft.flow.draftVersion })
  const { view } = await call<SavedViewDetail>(root + '/saved-views', { name: 'Monthly feedback report', revisionId: revision.id })
  const scheduleUrl = `/api/app/saved-views/${view.id}/schedule`

  await page.goto(`/app/flows/${flow.id}/results`)
  await page.getByText('Saved views and dashboards', { exact: true }).click()
  await page.getByRole('button', { name: view.name, exact: true }).click()
  await page.getByText('Schedule report email', { exact: true }).click()
  const schedule = page.locator('details.report-schedule')
  await expect(schedule.getByRole('status')).toHaveText('No email scheduled')
  await schedule.getByLabel('Frequency').selectOption('monthly')
  await schedule.getByRole('checkbox', { name: new RegExp(email.replaceAll('.', '\\.')) }).check()
  await schedule.getByRole('button', { name: 'Save email schedule' }).click()
  await expect(schedule.getByRole('status')).toHaveText(/^Next due \d{4}-\d{2}-01/)
  const settings = await call<ReportScheduleSettings>(scheduleUrl)
  expect(settings.schedule).toMatchObject({ cadence: 'monthly', enabled: true, recipients: [{ operatorId: settings.operators.find(operator => operator.email === email)!.id }] })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await schedule.getByRole('button', { name: 'Pause schedule' }).click()
  await expect(schedule.getByRole('status')).toHaveText('Schedule paused')

  const reportPath = `/app/saved-views/${view.id}`
  await page.context().clearCookies()
  await page.goto(reportPath)
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(reportPath)
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: view.name, exact: true })).toHaveCount(0)
  await page.getByLabel('Operator email').fill(email)
  await page.getByRole('button', { name: 'Send magic link' }).click()
  await expect(page.getByText(/Check your email/)).toBeVisible()
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${reportPath}$`))
  await expect(page.getByRole('heading', { name: view.name, exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back to form results' })).toHaveAttribute('href', `/app/flows/${flow.id}/results`)
})
