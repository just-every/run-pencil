import { join } from 'node:path'
import { signupCsv } from '../fixtures/form-import/signup'
import { contract } from './contract'
import { expect } from './fixtures'
import { signInEmptyWorkspace } from './authoring-helpers'

contract(['IMPORT-001', 'IMPORT-002', 'IMPORT-003', 'IMPORT-004'], 'move a signup CSV through review, private readback, retry and undo', async ({ page }, info) => {
  info.setTimeout(90_000)
  const width = info.project.name === 'desktop' ? 1440 : 390
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
  const capture = async (name: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.PENCIL_CAPTURE_DIR) await page.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${width}-${name}.png`), fullPage: true })
  }
  const upload = async (text: string) => {
    await page.getByLabel('Response CSV (required)').setInputFiles({ name: 'signups.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
    await page.getByRole('button', { name: 'Review import', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Review the mapping' })).toBeVisible()
  }
  await signInEmptyWorkspace(page)
  await page.getByRole('link', { name: 'Import a form' }).click()
  await page.getByRole('combobox', { name: 'Source', exact: true }).selectOption('signup-csv')
  await page.getByText('Example CSV headings').click()
  await capture('source')
  const csv = signupCsv.replace('invite_code', 'Referral')
  await upload(csv.replace('bo@example.test', 'invalid'))
  const submit = page.getByRole('button', { name: 'Import reviewed form', exact: true })
  await expect(page.getByText(/Row 3, Work email.*valid email/)).toBeVisible()
  await expect(page.getByLabel(/IP address/)).toBeDisabled()
  await expect(submit).toBeDisabled()
  await capture('invalid')
  await upload(csv)
  await page.getByLabel(/3\. Referral/).selectOption({ label: 'Invite code (Short text)' })
  await expect(submit).toBeDisabled()
  await page.getByRole('button', { name: 'Refresh mapping report' }).click()
  const preview = page.getByRole('region', { name: 'Signup preview' })
  await expect(preview).toContainText('0042')
  await expect(preview).toContainText('2026-06-12T00:30:00.000Z')
  await expect(preview).not.toContainText('192.0.2.')
  await page.getByRole('checkbox', { name: /I have reviewed/ }).check()
  await capture('mapped')
  await submit.click()
  await expect(page.getByRole('heading', { name: 'Ready to verify · 0 / 3' })).toBeVisible()
  await capture('prepared')
  await page.getByRole('button', { name: 'Continue import' }).click()
  await expect(page.getByRole('heading', { name: 'completed · 3 / 3' })).toBeVisible()
  await page.getByRole('button', { name: 'Refresh mapping report' }).click()
  await expect(page.getByText(/These exact files were already imported/)).toBeVisible()
  await expect(submit).toHaveCount(0)
  await capture('completed')
  await page.getByRole('link', { name: 'View imported responses' }).click()
  await expect(page.getByText('0 live · 2 imported', { exact: true })).toBeVisible()
  const ledger = page.getByRole('region', { name: 'Response ledger' })
  await expect(ledger.getByRole('button', { name: 'View answers' })).toHaveCount(2)
  await ledger.getByRole('button', { name: 'View answers' }).last().click()
  for (const value of ['ava@example.test', 'Harbor, Inc.', '0042', 'Conference']) await expect(ledger).toContainText(value)
  await capture('readback')
  await page.goto('/app/import')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Undo import' }).click()
  await expect(page.getByRole('heading', { name: /undone/ })).toBeVisible()
  await capture('undone')
})
