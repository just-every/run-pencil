import { contract } from './contract'
import { expect, openMailLink, test } from './fixtures'
import { operatorEmail } from './auth-identity'
import { appHeaders } from './api-headers'
import type { BuilderDraft } from '../../src/core/app/api'

contract(['PART-001', 'RESP-010'], 'an operator enables partial capture and a respondent sees the disclosure before answering', async ({ page, browser }, info) => {
  test.setTimeout(90_000)
  const email = operatorEmail()
  await page.goto('/signin')
  await page.getByLabel('Operator email').fill(email)
  await page.getByRole('button', { name: /Send.*link/i }).click()
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your flows' })).toBeVisible()

  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { headers: appHeaders, data })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json()
  }
  const slug = `partial-answers-${info.project.name}-${Date.now()}`
  const { id } = await post('/api/app/flows', { title: 'Studio feedback', slug }) as { id: string }
  const api = `/api/app/flows/${id}`
  const draft = async () => (await page.request.get(`${api}/draft`)).json() as Promise<BuilderDraft>
  for (const step of [
    { kind: 'question', questionType: 'short_text', prompt: 'What worked well?', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'What should we improve?', required: true },
    { kind: 'completion', questionType: null, prompt: 'Thank you' },
  ]) await post(`${api}/draft/steps`, { expectedVersion: (await draft()).flow.draftVersion, step })

  await page.goto(`/app/flows/${id}/builder`)
  await page.getByText('Publication options', { exact: true }).click()
  await page.getByText('Partial responses', { exact: true }).click()
  await expect(page.getByLabel('Keep partial responses')).not.toBeChecked()
  await page.getByLabel('Keep partial responses').check()
  await page.getByRole('button', { name: 'Save partial response settings' }).click()
  await expect(page.getByText('Partial response settings saved. Publish to apply.')).toBeVisible()
  await post(`${api}/publish`, { expectedVersion: (await draft()).flow.draftVersion })

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: info.project.use.viewport })
  try {
    const respondent = await context.newPage()
    await respondent.goto(`/f/${slug}`)
    await expect(respondent.getByText(/Answers are saved as you go/)).toBeVisible()
    await respondent.getByRole('textbox', { name: 'What worked well?' }).fill('The studio was easy to find.')
    await respondent.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(respondent.getByRole('heading', { name: 'What should we improve?' })).toBeVisible()
    await respondent.getByRole('textbox', { name: 'What should we improve?' }).fill('Unfinished draft answer.')
  } finally {
    await context.close()
  }

  await page.goto(`/app/flows/${id}/results`)
  await page.getByRole('button', { name: 'Partial', exact: true }).click()
  const view = page.getByRole('region', { name: 'Partial responses' })
  await view.getByText(/Last step reached · What should we improve/).click()
  await expect(view.getByText('The studio was easy to find.')).toBeVisible()
  await expect(view.getByText('Unfinished draft answer.')).toHaveCount(0)
  await expect(view.getByRole('link', { name: 'Export partial response JSON' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to results' }).click()
  await expect(page.getByText(/0 matching completed responses/)).toBeVisible()
  await page.getByRole('button', { name: 'Partial', exact: true }).click()
  await view.getByText(/Last step reached · What should we improve/).click()
  await view.getByRole('button', { name: 'Delete partial response' }).click()
  await view.getByRole('button', { name: 'Confirm deletion' }).click()
  await expect(view.getByText('No partial responses for this selection.')).toBeVisible()
})
