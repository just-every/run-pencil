import type { Locator, Page } from '@playwright/test'
import example from '../../examples/brightpath-physio/form.json' with { type: 'json' }
import { addStep, signInEmptyWorkspace } from './authoring-helpers'
import { csvRows, downloadedText } from './export-helpers'
import { openFilters } from './filter-helpers'
import { expect, test } from './fixtures'

test('a clinic category and pre-submit review survive reuse and a label-only republication', async ({ page, browser }, info) => {
  test.setTimeout(120_000)
  const slug = `${example.slug}-${crypto.randomUUID().slice(0, 8)}`
  await signInEmptyWorkspace(page)
  await page.goto('/app/settings')
  await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
  await page.getByLabel('Business name', { exact: true }).fill(example.businessName)
  await page.getByLabel('Supporting line').fill(example.supportingLine)
  await page.getByLabel('Accent colour').fill(example.accent)
  await click(page, 'Save business branding')
  await expect(page.getByText('Business branding saved.', { exact: true })).toBeVisible()

  await page.goto('/app')
  await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
  await page.getByLabel('Flow name', { exact: true }).fill(example.title)
  await page.getByLabel('Public link', { exact: true }).fill(slug)
  await click(page, 'Create draft flow')
  await expect(page.getByRole('heading', { name: example.title, exact: true })).toBeVisible()
  const builderUrl = page.url()
  const inspector = page.getByRole('complementary', { name: 'Step settings' })
  const prompt = inspector.getByLabel('Prompt', { exact: true })
  const selectStep = (label: string) => page.locator('.step-list').getByText(label, { exact: true }).click()

  await addStep(page, 'Add completion screen')
  await prompt.fill(example.completion)
  await saveStep(page, inspector)
  await inspector.getByText('Respondent text', { exact: true }).click()
  await inspector.getByLabel('Submit button label').fill(example.submitLabel)
  await click(inspector, 'Save respondent text')
  await expect(page.getByText(/Respondent text saved to the draft/)).toBeVisible()

  await addStep(page, 'Add question')
  await prompt.fill(example.commentQuestion)
  await inspector.getByLabel('Question type').selectOption('long_text')
  await inspector.getByText('Extra wording', { exact: true }).click()
  await inspector.getByLabel('Why ask this?').fill(example.commentHint)
  await inspector.getByLabel('Default next screen').selectOption({ label: example.completion })
  await saveStep(page, inspector)

  await addStep(page, 'Add question')
  await prompt.fill(example.clinicQuestion)
  await inspector.getByLabel('Question type').selectOption('single_choice')
  await inspector.getByLabel('Required response').check()
  for (const [index, clinic] of example.clinics.entries()) {
    await click(inspector, 'Choice')
    await inspector.getByLabel(`Choice ${index + 1} label`).fill(clinic.label)
  }
  await inspector.getByLabel('Default next screen').selectOption({ label: example.commentQuestion })
  await saveStep(page, inspector)
  await click(inspector, 'Move up')
  await expect(page.locator('.step-prompt').first()).toHaveText(example.clinicQuestion)

  await page.getByText('Publication options', { exact: true }).click()
  await page.getByText('Hidden fields and identity', { exact: true }).click()
  await page.getByLabel('Review answers before submitting').check()
  await click(page, 'Save hidden fields')
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
  await click(page, 'Publish')
  await expect(page.getByRole('region', { name: 'Share this flow' })).toBeVisible()

  const respondent = await browser.newContext({ ...info.project.use, acceptDownloads: false })
  try {
    const publicPage = await respondent.newPage()
    await submit(publicPage, slug, 'City Centre', 'Headingley')
    await submit(publicPage, slug, 'Roundhay')
    await page.getByRole('link', { name: 'Results', exact: true }).click()
    const ledger = page.getByRole('region', { name: 'Response ledger' })
    const rows = ledger.getByRole('button', { name: 'View answers', exact: true })
    await expect(rows).toHaveCount(2)
    const search = ledger.getByRole('searchbox', { name: 'Search responses' })
    await search.fill('Headingley')
    await search.press('Enter')
    await expect(rows).toHaveCount(1)
    await rows.click()
    await expect(ledger.locator('.ledger-answer').filter({ hasText: example.clinicQuestion }).locator('dd')).toHaveText('Headingley')
    await search.fill('')
    await search.press('Enter')
    await expect(ledger.getByRole('button', { name: /View answers|Hide answers/ })).toHaveCount(2)
    await filterClinic(ledger, 'Headingley')
    const original = await exportClinic(ledger, 'Headingley')
    const [header, ...records] = csvRows(await exportFile(ledger, 'CSV')).filter(row => row.some(Boolean))
    expect(records).toHaveLength(1)
    expect(records[0][header.indexOf('response_id')]).toBe(original.response.id)
    expect(JSON.parse(records[0][header.indexOf('answers_json')])).toEqual(original.response.answers)

    await page.goto(builderUrl)
    await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
    await expect(prompt).toHaveValue(example.clinicQuestion)
    await inspector.getByLabel('Choice 2 label').fill('Headingley Clinic')
    await saveStep(page, inspector)
    await click(page, 'Publish')
    await expect(page.getByRole('region', { name: 'Share this flow' })).toBeVisible()
    await submit(publicPage, slug, 'Headingley Clinic')
    await page.getByRole('link', { name: 'Results', exact: true }).click()
    await filterClinic(ledger, 'Headingley Clinic')
    const renamed = await exportClinic(ledger, 'Headingley Clinic')
    expect(renamed.response.revisionId).not.toBe(original.response.revisionId)
    expect(renamed.answer.stepId).toBe(original.answer.stepId)
    expect(renamed.choiceId).toBe(original.choiceId)
    await page.getByLabel('Published revision').selectOption({ label: 'Revision 1' })
    await filterClinic(ledger, 'Headingley')
    expect((await exportClinic(ledger, 'Headingley')).response.id).toBe(original.response.id)
  } finally {
    await respondent.close()
  }

  await page.goto(builderUrl)
  await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
  await page.getByText('Publication options', { exact: true }).click()
  await click(page, 'Save as team template')
  await page.getByLabel('Template name', { exact: true }).fill(example.templateName)
  await page.getByLabel('Version to save').selectOption({ label: 'Current published version' })
  await click(page, 'Save template')
  await expect(page.getByText('Team template saved. Find it under New flow.')).toBeVisible()
  await page.getByRole('link', { name: 'All flows', exact: true }).click()
  await click(page, 'New flow')
  await page.getByLabel('Workspace template').selectOption({ label: example.templateName })
  await click(page, 'Create draft flow')
  await expect(prompt).toHaveValue(example.clinicQuestion)
  await expect(inspector.getByLabel('Choice 2 label')).toHaveValue('Headingley Clinic')
  await page.getByText('Publication options', { exact: true }).click()
  await page.getByText('Hidden fields and identity', { exact: true }).click()
  await expect(page.getByLabel('Review answers before submitting')).toBeChecked()
})

function click(scope: Page | Locator, name: string) {
  return scope.getByRole('button', { name, exact: true }).click()
}

async function saveStep(page: Page, inspector: Locator) {
  await click(inspector, 'Save')
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
}

async function submit(page: Page, slug: string, initialClinic: string, correctedClinic?: string) {
  await page.goto(`/f/${slug}`)
  await expect(page.locator('.respondent-shell[data-hydrated=true]')).toBeVisible()
  const brand = page.locator('.brand-identity')
  await expect(brand).toContainText(example.businessName)
  await expect(brand).toContainText(example.supportingLine)
  await expect(page.getByRole('heading', { name: example.clinicQuestion, exact: true })).toBeVisible()
  const choose = async (clinic: string) => {
    await page.getByRole('radio', { name: clinic, exact: true }).click()
    await click(page, 'Continue')
  }
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toHaveCSS('background-color', 'rgb(23, 99, 91)')
  await choose(initialClinic)
  await expect(page.getByText(example.commentHint, { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: example.commentQuestion, exact: true }).fill('The signs in reception were clear.')
  await click(page, 'Review answers')
  const review = page.getByRole('region', { name: 'Your answers', exact: true })
  await expect(review.getByRole('definition').first()).toHaveText(initialClinic)
  if (correctedClinic) {
    await review.getByRole('link', { name: `Edit ${example.clinicQuestion}`, exact: true }).click()
    await choose(correctedClinic)
    await click(page, 'Review answers')
    await expect(review.getByRole('definition').first()).toHaveText(correctedClinic)
  }
  // Let the real minimum-fill bot check pass, as it would for a respondent.
  await page.waitForTimeout(3100)
  await click(page, example.submitLabel)
  await expect(page.getByRole('heading', { name: example.completion, exact: true })).toBeVisible()
}

async function filterClinic(ledger: Locator, clinic: string) {
  await openFilters(ledger)
  await ledger.getByLabel('Question, hidden field or calculation').selectOption({ label: example.clinicQuestion })
  await ledger.getByLabel('Answer contains / equals').selectOption({ label: clinic })
  await expect(ledger.getByText(/1 matching completed responses/)).toBeVisible()
}

async function exportFile(ledger: Locator, format: 'CSV' | 'JSON') {
  const download = ledger.page().waitForEvent('download')
  await click(ledger, `Export ${format}`)
  return downloadedText(await download)
}

async function exportClinic(ledger: Locator, clinic: string) {
  const snapshot = JSON.parse(await exportFile(ledger, 'JSON'))
  expect(snapshot.responses).toHaveLength(1)
  const [response] = snapshot.responses
  const answer = response.answers.find((item: { label: string }) => item.label === example.clinicQuestion)
  expect(answer).toMatchObject({ stepId: expect.any(String), displayValue: clinic, value: 'headingley' })
  expect(snapshot.filter.answerStepId).toBe(answer.stepId)
  const choiceId = snapshot.filter.answerValue
  expect(choiceId).toBeTruthy()
  return { response, answer, choiceId }
}
