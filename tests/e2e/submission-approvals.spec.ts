import type { BuilderDraft } from '../../src/core/app/api'
import { appHeaders } from './api-headers'
import { operatorEmail } from './auth-identity'
import { contract } from './contract'
import { expect, openMailLink, test } from './fixtures'

test.use({ trace: 'off', actionTimeout: 10_000 })

contract('WORK-002', 'sets up approval stages in the inbox and shares a limited review with a signed-out approver', async ({ page, browser }, info) => {
  test.setTimeout(90_000)
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 844 })
  const email = operatorEmail()
  await page.goto('/signin')
  await page.getByLabel('Operator email').fill(email)
  await page.getByRole('button', { name: /Send.*link/i }).click()
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your flows' })).toBeVisible()

  let serial = 0
  async function call<T>(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST'): Promise<T> {
    const response = await page.request.fetch(path, {
      method,
      headers: { ...appHeaders, 'CF-Connecting-IP': `198.18.177.${++serial % 250}` },
      ...(data === undefined ? {} : { data }),
    })
    expect(response.ok(), path).toBe(true)
    return response.status() === 204 ? undefined as T : response.json()
  }
  const slug = `approval-browser-${info.project.name}-${Date.now()}`
  const { id } = await call<{ id: string }>('/api/app/flows', { slug, title: 'Purchase approval' })
  const root = '/api/app/flows/' + id
  for (const step of [
    { kind: 'question', questionType: 'currency', prompt: 'Requested amount', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'Private justification', required: true },
    { kind: 'completion', questionType: null, prompt: 'Request submitted' },
  ]) {
    const draft = await call<BuilderDraft>(root + '/draft')
    await call(root + '/draft/steps', { expectedVersion: draft.flow.draftVersion, step })
  }
  const draft = await call<BuilderDraft>(root + '/draft')
  await call(root + '/publish', { expectedVersion: draft.flow.draftVersion })
  const session = await call<{ operator: { id: string } }>('/auth/session')
  const departing = await call<{ id: string }>('/api/app/operators', {
    email: `${slug}@example.test`, displayName: 'Departing budget reviewer',
  })
  await page.goto(`/app/flows/${id}/inbox`)
  await page.getByText('Approval workflow', { exact: true }).click()
  const add = page.getByRole('button', { name: 'Add reviewer' })
  await add.click()
  const first = page.getByRole('group', { name: 'Reviewer 1' })
  await first.getByRole('combobox', { name: 'Operator', exact: true }).selectOption(departing.id)
  await add.click()
  const external = page.getByRole('group', { name: 'Reviewer 2' })
  await external.getByRole('combobox', { name: 'Reviewer type' }).selectOption('external')
  await external.getByLabel('External reviewer name').fill('External finance reviewer')
  await external.getByLabel('Requested amount', { exact: true }).check()
  await external.getByRole('combobox', { name: 'Route to this reviewer' }).selectOption(draft.steps[0].id)
  await external.getByRole('combobox', { name: 'Comparison' }).selectOption('greater_than')
  await external.getByLabel('Answer (USD)').fill('5000')
  await page.getByRole('button', { name: 'Save workflow' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Approval workflow saved.' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  const publicFlow = '/api/public/flows/' + slug
  const respondent = await call<{ sessionId: string; sessionToken: string }>(publicFlow + '/sessions', { deviceClass: 'mobile', source: 'direct' })
  const receipt = await call<{ responseId: string; disposition: string }>(publicFlow + '/responses', {
    ...respondent, idempotencyKey: 'browser-' + respondent.sessionId,
    answers: [{ stepId: draft.steps[0].id, value: '6000' }, { stepId: draft.steps[1].id, value: 'Replace internal equipment' }],
  })
  if (receipt.disposition === 'quarantined') await call(`/api/app/responses/${receipt.responseId}/release`, {})
  await call(`/api/app/operators/${departing.id}`, undefined, 'DELETE')
  await page.reload()
  await page.getByRole('button', { name: /^Open / }).click()
  const panel = page.getByRole('region', { name: 'Approvals', exact: true })
  await expect(panel.getByText(/Waiting on earlier stages/)).toBeVisible()
  await expect(panel.getByText(/Needs a replacement reviewer/)).toBeVisible()
  await panel.getByLabel('Replacement reviewer').selectOption(session.operator.id)
  await panel.getByRole('button', { name: 'Assign reviewer' }).click()
  await panel.getByLabel('Comment').fill('Budget reviewed.')
  await panel.getByRole('button', { name: 'Record decision' }).click()
  await expect(panel.getByText('Budget reviewed.')).toBeVisible()
  await panel.getByRole('button', { name: 'Create review link' }).click()
  const link = panel.getByLabel('Single-use review link')
  await expect(link).toBeVisible()

  const context = await browser.newContext({ viewport: page.viewportSize() })
  try {
    const publicPage = await context.newPage()
    expect((await publicPage.request.get('/approval/invalid/invalid')).status()).toBe(400)
    const reviewUrl = await link.inputValue()
    await publicPage.goto(reviewUrl)
    await publicPage.getByRole('button', { name: 'Open approval' }).click()
    await expect(publicPage.getByText('$6,000.00', { exact: true })).toBeVisible()
    await expect(publicPage.getByText('Private justification', { exact: true })).toHaveCount(0)
    await expect(publicPage.getByText('Replace internal equipment', { exact: true })).toHaveCount(0)
    expect(await publicPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await publicPage.getByRole('combobox', { name: 'Decision' }).selectOption('changes_requested')
    await publicPage.getByLabel('Comment').fill('Please revise the quote.')
    await publicPage.getByRole('button', { name: 'Record decision' }).click()
    await expect(publicPage.getByRole('status')).toHaveText('Decision recorded · Changes requested')
    await publicPage.goto('about:blank')
    await publicPage.goto(reviewUrl)
    await publicPage.getByRole('button', { name: 'Open approval' }).click()
    await expect(publicPage.getByRole('alert')).toHaveText('This approval link is unavailable.')
  } finally {
    await context.close()
  }
  await panel.getByRole('button', { name: 'Refresh approvals' }).click()
  await expect(panel.getByText('Please revise the quote.')).toBeVisible()
  await expect(panel.getByRole('status')).toHaveText('Changes requested')
})
