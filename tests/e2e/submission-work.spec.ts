import type { SubmissionOptions } from '../../src/core/features/submissions/model'
import { collectResponseSearchScenario } from '../response-search-scenario'
import type { ScenarioCall } from '../results-scenario'
import { appHeaders } from './api-headers'
import { operatorEmail } from './auth-identity'
import { contract } from './contract'
import { expect, openMailLink } from './fixtures'

contract('WORK-004', 'operators open the linked submission, schedule handoff email and cancel it in the inbox', async ({ page }, info) => {
  const email = operatorEmail()
  await page.goto('/signin')
  await page.getByLabel('Operator email').fill(email)
  await page.getByRole('button', { name: /Send.*link/i }).click()
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your flows' })).toBeVisible()

  let serial = 0
  const call: ScenarioCall = async <T,>(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST') => {
    const response = await page.request.fetch(path, { method, headers: { ...appHeaders, 'CF-Connecting-IP': `198.18.187.${++serial % 250}` },
      ...(data === undefined ? {} : { data }) })
    expect(response.ok(), path).toBe(true)
    return response.status() === 204 ? undefined as T : await response.json() as T
  }
  const scenario = await collectResponseSearchScenario(call, `work-${info.project.name}-${Date.now()}`)
  const { operators } = await call<SubmissionOptions>(scenario.path + '/submissions/options')
  expect(operators.length).toBeGreaterThanOrEqual(2)
  const inboxLink = `/app/flows/${scenario.flowId}/inbox?submission=${scenario.slow}`
  await page.context().clearCookies()
  await page.goto(inboxLink)
  await expect(page).toHaveURL(url => url.pathname === '/signin' && url.searchParams.get('returnTo') === inboxLink)
  await page.getByLabel('Operator email').fill(email)
  await page.getByRole('button', { name: /Send.*link/i }).click()
  await expect(page.getByText(/Check your email/)).toBeVisible()
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page).toHaveURL(url => url.pathname + url.search === inboxLink)
  await expect(page.locator('.submission-inbox tbody tr')).toHaveCount(1)
  await expect(page.locator('#submission-detail .answers')).toContainText('The queue moved slowly.')
  const work = page.getByRole('region', { name: 'Approvals and handoffs' })
  await work.getByRole('button', { name: 'Schedule work' }).click()
  await work.getByLabel('Work type').selectOption('handoff')
  await work.getByLabel('Send reminders to').selectOption(operators[0].id)
  await work.getByLabel('Escalate to').selectOption(operators[1].id)
  await work.getByLabel('Reminder 1 (hours)', { exact: true }).fill('2')
  await work.getByLabel('Reminder 2 (hours)', { exact: true }).fill('4')
  await work.getByLabel('Escalation deadline (hours)').fill('6')
  await work.getByRole('button', { name: 'Save schedule' }).click()
  await expect(work.getByRole('listitem')).toHaveCount(3)
  await expect(work.getByRole('listitem')).toHaveText([/^Reminder .* Scheduled$/, /^Reminder .* Scheduled$/, /^Escalation .* Scheduled$/])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.reload()
  await expect(work.getByRole('status')).toHaveText('Pending')
  await work.getByRole('button', { name: 'Cancel scheduled work' }).click()
  await expect(work.getByRole('status')).toHaveText('Cancelled')
  await expect(work.getByRole('listitem')).toHaveText([/^Reminder .* Cancelled$/, /^Reminder .* Cancelled$/, /^Escalation .* Cancelled$/])
})
