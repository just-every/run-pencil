import { fileURLToPath } from 'node:url'
import { expect, test } from './fixtures'
import { signInEmptyWorkspace } from './authoring-helpers'
import { csvRows, downloadedText } from './export-helpers'

const example = fileURLToPath(new URL('../../examples/atlas-robotics/warehouse-robot-support.typeform.json', import.meta.url))

test('the Atlas Robotics example imports, branches, finds asset IDs and exports the filtered answer', async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000)
  await signInEmptyWorkspace(page)
  await page.goto('/app/settings')
  await page.getByLabel('Business name', { exact: true }).fill('Atlas Robotics')
  await page.getByLabel('Supporting line').fill('Support for your warehouse robot fleet')
  await page.getByLabel('Accent colour').fill('#155E75')
  await page.getByRole('button', { name: 'Save business branding' }).click()
  await expect(page.getByText('Business branding saved.', { exact: true })).toBeVisible()

  await page.goto('/app')
  await page.getByRole('link', { name: 'Import a form' }).click()
  await page.getByLabel('Form definition JSON').setInputFiles(example)
  await page.getByRole('button', { name: 'Review import', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Review the mapping' })).toBeVisible()
  await page.getByLabel(/I have reviewed every changed or unsupported field/).check()
  await page.getByRole('button', { name: 'Import reviewed form', exact: true }).click()
  await page.getByRole('button', { name: 'Continue import', exact: true }).click()
  await page.getByRole('link', { name: 'Open the imported draft' }).click()
  await expect(page.getByRole('heading', { name: 'Warehouse robot support', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()
  const publicLink = await page.getByRole('link', { name: 'View public flow' }).getAttribute('href')
  const visitor = await browser.newPage({ baseURL, viewport: page.viewportSize() ?? undefined })
  try {
    for (const [asset, issue, answer, receipt] of [
      ['AR-BER-1042', 'The robot stopped at the loading bay.', 'Yes', 'Your report is saved. Call your Atlas Robotics support number for a shift stoppage.'],
      ['AR-BER-1043', 'The charge indicator was slow to update.', 'No', 'Atlas Robotics received your report.'],
    ]) {
      await visitor.goto(publicLink!)
      await expect(visitor.locator('.respondent-shell[data-hydrated=true]')).toBeVisible()
      const brand = visitor.locator('.brand-identity')
      await expect(brand).toContainText('Atlas Robotics')
      await expect(brand).toContainText('Support for your warehouse robot fleet')
      await expect(visitor.getByRole('heading', { name: 'Tell us what happened with your warehouse robot' })).toBeVisible()
      await expect(visitor.getByRole('button', { name: 'Begin', exact: true })).toHaveCSS('background-color', 'rgb(21, 94, 117)')
      await visitor.getByRole('button', { name: 'Begin', exact: true }).click()
      const field = visitor.getByRole('textbox', { name: 'Robot asset ID' })
      await expect(field).toHaveAttribute('aria-required', 'true')
      await field.fill(asset)
      await visitor.getByRole('button', { name: 'Continue', exact: true }).click()
      await visitor.getByRole('textbox', { name: 'What happened?' }).fill(issue)
      await visitor.getByRole('button', { name: 'Continue', exact: true }).click()
      await visitor.getByRole('radio', { name: answer, exact: true }).click()
      // Let the production minimum-time bot check pass before submitting.
      await visitor.waitForTimeout(3100)
      await visitor.getByRole('button', { name: 'Submit response', exact: true }).click()
      await expect(visitor.getByRole('heading', { name: receipt, exact: true })).toBeVisible()
    }
  } finally {
    await visitor.context().close()
  }

  await page.getByRole('link', { name: 'Results', exact: true }).click()
  const ledger = page.getByRole('region', { name: 'Response ledger' })
  const rows = ledger.getByRole('button', { name: 'View answers', exact: true })
  await expect(rows).toHaveCount(2)
  const search = ledger.getByRole('searchbox', { name: 'Search responses', exact: true })
  await search.fill('AR-BER-1042')
  await search.press('Enter')
  await expect(rows).toHaveCount(1)
  await rows.click()
  await expect(ledger.getByRole('term').filter({ hasText: 'Robot asset ID' })).toBeVisible()
  await expect(ledger.locator('.ledger-answer mark')).toHaveText('AR-BER-1042')

  const assetAnswer = expect.objectContaining({ label: 'Robot asset ID', value: 'AR-BER-1042' })
  const jsonDownload = page.waitForEvent('download')
  await ledger.getByRole('button', { name: 'Export JSON' }).click()
  const json = JSON.parse(await downloadedText(await jsonDownload))
  expect(json.filter).toMatchObject({ search: 'AR-BER-1042' })
  expect(json.responses).toHaveLength(1)
  expect(json.responses[0].answers).toContainEqual(assetAnswer)

  const csvDownload = page.waitForEvent('download')
  await ledger.getByRole('button', { name: 'Export CSV' }).click()
  const [columns, ...records] = csvRows(await downloadedText(await csvDownload))
  expect(records).toHaveLength(1)
  expect(JSON.parse(records[0][columns.indexOf('answers_json')])).toContainEqual(assetAnswer)
})
