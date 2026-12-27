import { expect, test } from './fixtures'
import type { BuilderDraft } from '../../src/core/app/api'
import { cancelTrialBesideDrafts, compareTemplatePaths, expectStoredOutline, storedPath, templateOutline } from './template-preview-journey'
import { checkAuthoringLayout, signInEmptyWorkspace } from './authoring-helpers'

test('built-in templates each progress from an empty dashboard to publication, response and counted result', async ({ page }, info) => {
  test.setTimeout(90_000)
  for (const template of ['Customer feedback', 'NPS', 'Contact/lead']) {
    await test.step(template, async () => {
      await page.context().clearCookies()
  test.setTimeout(90_000)
  const device = await page.context().newCDPSession(page)
  await device.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await signInEmptyWorkspace(page)
  for (const name of ['Customer feedback', 'NPS', 'Contact/lead']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  const longestTitle = (await page.locator('.template-gallery button').allTextContents()).sort((a, b) => b.length - a.length)[0]
  await page.getByRole('button', { name: longestTitle, exact: true }).click()
  await checkAuthoringLayout(page)
  await page.screenshot({ path: info.outputPath(`${info.project.name}-gallery-longest.png`), fullPage: true })
  await page.getByLabel('Search templates', { exact: true }).fill('Delivery experience')
  await expect(page.getByRole('button', { name: 'Delivery experience', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'NPS', exact: true })).toHaveCount(0)
  await page.getByLabel('Template category', { exact: true }).selectOption('Customer feedback')
  await page.getByRole('button', { name: 'Delivery experience', exact: true }).click()
  await expect(templateOutline(page)).toHaveCount(2)
  const outline = await templateOutline(page).allInnerTexts()
  const shown = template === 'Customer feedback' ? await compareTemplatePaths(page) : undefined
  await checkAuthoringLayout(page)
  await page.getByLabel('Search templates', { exact: true }).fill('')
  await page.getByLabel('Template category', { exact: true }).selectOption('All categories')
  await page.getByRole('button', { name: template, exact: true }).click()
  await page.getByRole('button', { name: 'Create draft flow' }).click()
  await expect(page.getByRole('heading', { name: template, exact: true })).toBeVisible()
  const flowId = /flows\/([^/]+)\//.exec(page.url())![1]
  const builderUrl = page.url()
  await checkAuthoringLayout(page)
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Share this flow' })).toBeVisible()
  await checkAuthoringLayout(page)
  await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()
  const publicUrl = await page.getByRole('region', { name: 'Share this flow' }).getByLabel('Public link', { exact: true }).inputValue()
  await page.getByRole('button', { name: 'Edit steps', exact: true }).click()
  await checkAuthoringLayout(page)
  await page.screenshot({ path: `test-results/${info.project.name}-${template.replace(/\W/g, '-')}-builder.png`, fullPage: true })
  await page.getByRole('link', { name: 'All flows', exact: true }).click()
  await expect(page.locator('.flow-card').filter({ has: page.getByRole('heading', { name: template, exact: true }) })).toBeVisible()
  await page.getByRole('button', { name: 'New flow', exact: true }).click()
  for (const name of ['Customer feedback', 'NPS', 'Contact/lead']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.goto(publicUrl)
  await expect(page.locator('.respondent-shell[data-hydrated=true]')).toBeVisible()
  if (template === 'Customer feedback') {
    await page.getByRole('radio', { name: 'Great', exact: true }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('textbox', { name: 'What could we do better?' }).fill('Synthetic feedback from a customer.')
  } else if (template === 'NPS') {
    await page.getByRole('radio', { name: '9', exact: true }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('textbox', { name: 'What is the main reason for your score?' }).fill('Synthetic recommendation reason.')
  } else {
    await page.getByRole('textbox', { name: 'What is your name?' }).fill('Synthetic customer')
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('textbox', { name: 'What is your email address?' }).fill('customer@example.test')
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('textbox', { name: 'How can we help?' }).fill('Synthetic enquiry.')
  }
  // The production admission policy classifies unrealistically fast submissions.
  // Spend a normal reading interval on the final answer, without altering policy.
  await page.waitForTimeout(3200)
  await page.getByRole('button', { name: 'Submit response', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Thank you. Your response has been received.' })).toBeVisible()
  const results = await (await page.request.get(`/api/app/flows/${flowId}/results`)).json()
  expect(results.completedResponses).toBe(1)
  await page.goto(builderUrl)
  await page.getByRole('link', { name: 'All flows', exact: true }).click()
  const card = page.locator('.flow-card').filter({ has: page.getByRole('heading', { name: template, exact: true }) })
  await expect(card.getByText('1 response', { exact: false })).toBeVisible()
  await checkAuthoringLayout(page)
  if (template === 'Customer feedback') {
    // What a cancelled trial keeps does not depend on a slow device; the authoring and response steps around it stay slowed.
    await device.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await cancelTrialBesideDrafts(page, shown!)
    await device.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await page.getByRole('button', { name: 'New flow', exact: true }).click()
    await page.getByLabel('Search templates', { exact: true }).fill('Delivery experience')
    await page.getByLabel('Template category', { exact: true }).selectOption('Customer feedback')
    await page.getByRole('button', { name: 'Delivery experience', exact: true }).click()
    await expect(templateOutline(page)).toHaveText(outline)
    await page.getByRole('button', { name: 'Create draft flow', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Delivery experience', exact: true })).toBeVisible()
    await checkAuthoringLayout(page)
    const branchId = /flows\/([^/]+)\//.exec(page.url())![1]
    const branchDraft: BuilderDraft = await (await page.request.get(`/api/app/flows/${branchId}/draft`)).json()
    expectStoredOutline(outline, branchDraft)
    await page.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Share this flow' })).toBeVisible()
    await checkAuthoringLayout(page)
    const branchUrl = await page.getByRole('region', { name: 'Share this flow' }).getByLabel('Public link', { exact: true }).inputValue()
    await page.goto(branchUrl)
    await expect(page.locator('.respondent-shell[data-hydrated=true]')).toBeVisible()
    await page.getByRole('radio', { name: 'Positive', exact: true }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('textbox', { name: storedPath(branchDraft, 'Positive')[1], exact: true }).fill('Keep the careful delivery updates.')
    const response = page.waitForResponse(response => response.url().endsWith('/responses') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Submit response', exact: true }).click()
    expect((await response).status()).toBe(201)
    await expect(page.getByRole('heading', { name: 'Thank you. Your response has been received.' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`${info.project.name}-gallery-branch-response.png`), fullPage: true })
  }
    })
  }
})
