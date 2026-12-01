import type { BuilderDraft, Ledger } from '../../src/core/app/api'
import { signInEmptyWorkspace } from './authoring-helpers'
import { contract } from './contract'
import { csvRows, downloadedText } from './export-helpers'
import { expect, test } from './fixtures'

contract(['FIELD-011', 'FLOW-002'], 'authors a branched statement with rich recall, then collects and exports only the two questions', async ({ page }, info) => {
  test.setTimeout(120_000)
  page.setDefaultTimeout(15_000)
  await signInEmptyWorkspace(page)
  const slug = `orientation-${info.project.name}-${Date.now()}`
  const call = async <T,>(url: string, data?: unknown) => {
    const response = await page.request.fetch(url, data === undefined ? {} : { method: 'POST', data })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json() as Promise<T>
  }
  const { id } = await call<{ id: string }>('/api/app/flows', { title: 'Orientation', slug })
  const base = `/api/app/flows/${id}`
  const read = () => call<BuilderDraft>(`${base}/draft`)
  for (const step of [
    { kind: 'question', questionType: 'yes_no', prompt: 'Are you new here?', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'What would you like to learn?', required: true },
    { kind: 'completion', questionType: null, prompt: 'Orientation received' },
  ]) await call(`${base}/draft/steps`, { expectedVersion: (await read()).flow.draftVersion, step })
  const [newHere, interest] = (await read()).steps

  await page.goto(`/app/flows/${id}/builder`)
  const rail = page.getByRole('complementary', { name: 'Flow steps' })
  const settings = page.getByRole('complementary', { name: 'Step settings' })
  const save = settings.getByRole('button', { name: 'Save', exact: true })
  const saved = page.getByText('Saved.', { exact: true })
  await rail.getByRole('button', { name: 'Add step', exact: true }).click()
  await rail.getByRole('menuitem', { name: 'Add statement', exact: true }).click()
  await settings.getByLabel('Statement heading', { exact: true }).fill('Before the next question')
  await settings.getByLabel('Statement text', { exact: true }).fill('## Orientation\n\n- *Take your time.*\n- See the [guide](https://example.com/orientation).\n\nYou answered:')
  await settings.getByText('Insert an earlier answer', { exact: true }).click()
  await settings.getByRole('button', { name: 'Insert answer: Are you new here?' }).click()
  await settings.getByLabel('Continue label', { exact: true }).fill('Back to the questions')
  await settings.getByText('Statement image', { exact: true }).click()
  const imageUrl = 'https://example.com/orientation.png'
  const imageAlt = 'Orientation diagram'
  await settings.getByLabel('Image URL', { exact: true }).fill(imageUrl)
  await settings.getByLabel('Image alt text', { exact: true }).fill(imageAlt)
  await save.click()
  await expect(saved).toBeVisible()
  const statement = (await read()).steps[1]
  expect(statement).toMatchObject({ kind: 'statement', prompt: 'Before the next question', nextStepId: interest.id })

  const origins = page.getByText('Approved statement origins', { exact: true })
  await origins.click()
  await page.getByLabel('Approved HTTPS origins', { exact: true }).fill('https://example.com')
  await page.getByRole('button', { name: 'Save statement origins', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Preview draft', exact: true })).toBeEnabled()

  await rail.getByRole('button', { name: /Are you new here/ }).click()
  await settings.getByRole('combobox', { name: 'Default next screen', exact: true }).selectOption(interest.id)
  await settings.getByRole('button', { name: 'Add rule', exact: true }).click()
  await settings.getByLabel('Then go to', { exact: true }).selectOption(statement.id)
  await save.click()
  await expect(saved).toBeVisible()
  expect((await read()).branchRules).toMatchObject([{ sourceStepId: newHere.id, destinationStepId: statement.id, expectedValue: true }])

  await page.getByRole('button', { name: 'Preview draft', exact: true }).click()
  const preview = page.getByRole('region', { name: 'Draft preview' })
  await preview.getByRole('radio', { name: 'Yes', exact: true }).check()
  await preview.getByRole('button', { name: 'Continue preview', exact: true }).click()
  await expect(preview.getByText('You answered: Yes', { exact: true })).toBeVisible()
  await preview.getByRole('button', { name: 'Back to the questions', exact: true }).click()
  await expect(preview.getByRole('heading', { name: 'What would you like to learn?', exact: true })).toBeVisible()
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Share this flow' })).toBeVisible()

  const imageRequests: string[] = []
  await page.route(imageUrl, async route => {
    imageRequests.push(route.request().url())
    await route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sK30AAAAASUVORK5CYII=', 'base64') })
  })
  await page.goto(`/f/${slug}`)
  await expect(page.getByText('Question 1 of 2', { exact: true })).toBeVisible()
  await page.getByRole('radio', { name: 'Yes', exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Before the next question', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Orientation', exact: true, level: 3 })).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('link', { name: 'guide' })).toHaveAttribute('href', 'https://example.com/orientation')
  await expect(page.getByText('You answered: Yes', { exact: true })).toBeVisible()
  await expect(page.getByText('1 remaining', { exact: true })).toBeVisible()
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await expect(page.getByRole('img', { name: imageAlt, exact: true })).toHaveCount(0)
  expect(imageRequests).toEqual([])
  await page.getByRole('button', { name: `Load image: ${imageAlt}`, exact: true }).click()
  await expect(page.getByRole('img', { name: imageAlt, exact: true })).toHaveJSProperty('naturalWidth', 1)
  expect(imageRequests).toEqual([imageUrl])
  await page.getByRole('button', { name: 'Back to the questions', exact: true }).click()
  await expect(page.getByText('Question 2 of 2', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: 'What would you like to learn?' }).fill('Hours and locations')
  await page.waitForTimeout(3200)
  await page.getByRole('button', { name: 'Submit response', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Orientation received', exact: true })).toBeVisible()

  const ledger = await call<Ledger>(`${base}/ledger`)
  expect(ledger.responses).toHaveLength(1)
  expect(ledger.responses[0].answers.map(answer => answer.stepId)).toEqual([newHere.id, interest.id])
  expect(ledger.responses[0].omittedQuestions).toEqual([])
  await page.goto(`/app/flows/${id}/results`)
  const reach = page.getByRole('region', { name: 'Statement reach and drop-off', exact: true })
  await expect(reach.getByRole('heading', { name: 'Before the next question' })).toBeVisible()
  await expect(reach.getByText(/1 distinct sessions reached/)).toBeVisible()
  const region = page.getByRole('region', { name: 'Response ledger', exact: true })
  await region.getByRole('button', { name: 'View answers', exact: true }).click()
  await expect(region.getByRole('term')).toHaveText(['1. Are you new here?', '2. What would you like to learn?'])
  const downloaded = page.waitForEvent('download')
  await region.getByRole('button', { name: 'Export CSV' }).click()
  const csv = csvRows(await downloadedText(await downloaded))
  expect(csv).toHaveLength(2)
  expect(csv[0]).not.toContain('Before the next question')
  const answers = JSON.parse(csv[1][csv[0].indexOf('answers_json')]) as Array<{ stepId: string }>
  expect(answers.map(answer => answer.stepId)).toEqual([newHere.id, interest.id])
})

contract(['FIELD-011', 'FIELD-008'], 'shows a statement between classic-page questions and keeps its recall plain', async ({ page }, info) => {
  test.setTimeout(120_000)
  page.setDefaultTimeout(15_000)
  await signInEmptyWorkspace(page)
  const slug = `classic-instructions-${info.project.name}-${Date.now()}`
  const call = async <T,>(url: string, data?: unknown) => {
    const response = await page.request.fetch(url, data === undefined ? {} : { method: 'POST', data })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json() as Promise<T>
  }
  const { id } = await call<{ id: string }>('/api/app/flows', { title: 'Classic instructions', slug })
  const base = `/api/app/flows/${id}`
  const read = () => call<BuilderDraft>(`${base}/draft`)
  for (const step of [
    { kind: 'question', questionType: 'short_text', prompt: 'Your display name', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'Your request', required: true },
    { kind: 'completion', questionType: null, prompt: 'Request saved' },
  ]) await call(`${base}/draft/steps`, { expectedVersion: (await read()).flow.draftVersion, step })
  const [name, request] = (await read()).steps
  await page.goto(`/app/flows/${id}/builder`)
  const settings = page.getByRole('complementary', { name: 'Step settings' })
  await settings.getByText('Screen layout and visibility', { exact: true }).click()
  await settings.getByLabel('Layout', { exact: true }).selectOption('page')
  await settings.getByLabel('Screen title', { exact: true }).fill('Request details')
  await settings.getByLabel('Last included question', { exact: true }).selectOption(request.id)
  await settings.getByRole('button', { name: 'Save screen layout', exact: true }).click()
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add step', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Add statement', exact: true }).click()
  await settings.getByLabel('Statement heading', { exact: true }).fill('Before writing your request')
  await settings.getByLabel('Statement text', { exact: true }).fill(`**Replying as {{${name.id}}}**.`)
  await settings.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Share this flow' })).toBeVisible()
  await page.goto(`/f/${slug}`)
  await expect(page.getByText('Page 1 of 1 · 2 questions', { exact: true })).toBeVisible()
  await expect(page.locator('.screen-questions h2')).toHaveText(['Your display name', 'Before writing your request', 'Your request'])
  const literal = '[My name](https://example.com) <img src=x>'
  await page.getByRole('textbox', { name: 'Your display name' }).fill(literal)
  const block = page.getByRole('region', { name: 'Before writing your request' })
  await expect(block.locator('strong')).toHaveText(`Replying as ${literal}`)
  await expect(block.locator('img, a')).toHaveCount(0)
  await page.getByRole('button', { name: 'Submit response', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Your request')
  await page.getByRole('textbox', { name: 'Your request' }).fill('Tell me more')
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  await page.waitForTimeout(3200)
  await page.getByRole('button', { name: 'Submit response', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Request saved' })).toBeVisible()
})
