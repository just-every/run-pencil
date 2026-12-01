import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import type { BuilderDraft } from '../../src/core/app/api'
import { appHeaders } from './api-headers'
import { operatorEmail } from './auth-identity'
import { contract } from './contract'
import { expect, openMailLink } from './fixtures'

contract('WORK-003', 'the builder shares a private continuation with a second respondent', async ({ page, browser }) => {
  const email = operatorEmail()
  expect((await page.request.post('/auth/magic-link', { headers: appHeaders, data: { email } })).ok()).toBe(true)
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  const slug = 'request-handoff-' + randomUUID().slice(0, 8)
  const created = await page.request.post('/api/app/flows', { headers: appHeaders, data: { title: 'Join a project', slug } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json()
  const app = `/api/app/flows/${id}`
  for (const prompt of ['Project name', 'Private budget', 'Manager decision', 'Request received']) {
    const draft = await page.request.get(app + '/draft').then(response => response.json() as Promise<BuilderDraft>)
    const step = prompt === 'Request received'
      ? { kind: 'completion', questionType: null, prompt }
      : { kind: 'question', questionType: 'short_text', prompt, required: true }
    const added = await page.request.post(app + '/draft/steps', { headers: appHeaders, data: { expectedVersion: draft.flow.draftVersion, step } })
    expect(added.ok()).toBe(true)
  }
  await page.goto(`/app/flows/${id}/builder`)
  await page.getByText('Publication options', { exact: true }).click()
  await page.getByText('Two-person form', { exact: true }).click()
  await page.getByLabel('Start the second section at').selectOption({ label: 'Manager decision' })
  await page.getByRole('checkbox', { name: 'Project name' }).check()
  await page.getByRole('button', { name: 'Save two-person settings' }).click()
  await expect(page.getByText('Two-person settings saved. Publish to apply them.')).toBeVisible()
  const publishing = page.waitForResponse(response => response.url().endsWith(app + '/publish') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  expect((await publishing).status()).toBe(201)

  await page.context().clearCookies()
  // A normal collection link can already use this name as a hidden-field parameter.
  await page.goto(`/f/${slug}?handoff=campaign`)
  await expect(page.getByRole('heading', { name: 'Project name' })).toBeVisible()
  await page.getByRole('textbox').fill('Community garden')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Private budget' })).toBeVisible()
  await page.getByRole('textbox').fill('Budget for organizers only')
  await new Promise(resolve => setTimeout(resolve, 3100))
  await page.getByRole('button', { name: 'Save and get link' }).click()
  await expect(page.getByRole('heading', { name: 'First section saved' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'First section saved' })).toBeFocused()
  const link = await page.getByRole('textbox', { name: 'Private continuation link' }).inputValue()

  const otherContext = await browser.newContext({ viewport: page.viewportSize() ?? undefined })
  try {
    const second = await otherContext.newPage()
    const document = await second.goto(link)
    expect(document?.headers()['referrer-policy']).toBe('no-referrer')
    await expect(second.getByRole('heading', { name: 'Manager decision' })).toBeVisible()
    await expect(second.getByText('Community garden', { exact: true })).toBeVisible()
    await expect(second.getByText(/Private budget|Budget for organizers only/)).toHaveCount(0)
    await expect(second.getByRole('button', { name: 'Back' })).toHaveCount(0)
    expect((await new AxeBuilder({ page: second }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
    await second.getByRole('textbox').fill('Approved')
    await new Promise(resolve => setTimeout(resolve, 3100))
    await second.getByRole('button', { name: 'Submit response' }).click()
    await expect(second.getByRole('heading', { name: 'Request received' })).toBeVisible()
    await second.reload()
    await expect(second.getByRole('heading', { name: 'This response is complete.' })).toBeVisible()
  } finally { await otherContext.close() }
})
