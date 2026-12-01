import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { readFile } from 'node:fs/promises'
import { contract } from './contract'
import { expect, test } from './fixtures'
import { addStep, signInEmptyWorkspace } from './authoring-helpers'
import { appHeaders } from './api-headers'
import { executableHeader, sampleJpeg, samplePdf } from '../file-upload-fixtures'

contract('FILE-001', 'builders publish file limits, respondents attach PDF and JPEG, and inbox links expire and revoke on erasure', async ({ page, browser }, info) => {
  test.setTimeout(150_000)
  const title = `Upload documents ${info.project.name}`
  const question = 'Attach a PDF and a photo'
  await signInEmptyWorkspace(page)
  await page.getByRole('button', { name: 'Blank flow', exact: true }).click()
  await page.getByLabel('Flow name').fill(title)
  await page.getByRole('button', { name: 'Create draft flow' }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  const editor = page.getByRole('complementary', { name: 'Step settings' })
  const rail = page.getByRole('complementary', { name: 'Flow steps' })
  const save = async () => {
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
  }
  await addStep(rail, 'Add question')
  await editor.getByLabel('Prompt', { exact: true }).fill(question)
  await editor.getByLabel('Question type').selectOption('file_upload')
  await editor.getByLabel('Maximum files').fill('2')
  await editor.getByLabel('Maximum size per file (KiB)').fill('128')
  await editor.getByLabel('PNG', { exact: true }).uncheck()
  await editor.getByLabel('WebP', { exact: true }).uncheck()
  await editor.getByLabel('Required response').check()
  await save()
  await addStep(rail, 'Add completion screen')
  await editor.getByLabel('Prompt', { exact: true }).fill('Attachments received')
  await save()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()
  const publicLink = await page.getByLabel('Public link', { exact: true }).inputValue()
  const flowId = /\/flows\/([^/]+)\//.exec(page.url())![1]
  const mobile = info.project.name === 'mobile'
  const respondent = await browser.newContext({ viewport: page.viewportSize()!, isMobile: mobile, hasTouch: mobile })
  try {
    const form = await respondent.newPage()
    await form.goto(publicLink)
    const files = form.locator('input[type=file]')
    await expect(files).toHaveAccessibleName(question)
    await expect(files).toBeEnabled()
    await expect(files).toHaveAttribute('accept', 'application/pdf,image/jpeg')
    await expect(form.getByText('Up to 2 files, 128 KiB each. PDF, JPEG.')).toBeVisible()
    const send = form.getByRole('button', { name: 'Submit response', exact: true })
    const pdf = { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: samplePdf() }
    const jpeg = { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: sampleJpeg }
    await files.setInputFiles([pdf, jpeg, jpeg])
    await expect(form.getByRole('alert')).toHaveText('Select up to 2 files.')
    await files.setInputFiles({ ...pdf, name: 'renamed.pdf', buffer: executableHeader })
    const refused = form.waitForResponse(response => new URL(response.url()).pathname.endsWith('/responses/upload'))
    await send.click()
    expect((await refused).status()).toBe(400)
    await expect(form.getByRole('alert')).toHaveText('A file’s contents do not match its declared type.')
    await form.getByRole('button', { name: 'Remove renamed.pdf' }).click()
    await files.setInputFiles([pdf, jpeg])
    await expect(form.getByText('invoice.pdf', { exact: false })).toBeVisible()
    await expect(form.getByText('photo.jpg', { exact: false })).toBeVisible()
    // Keep the published abuse policy and give the browser a real reading window.
    await form.waitForTimeout(3200)
    const submitted = form.waitForResponse(response => new URL(response.url()).pathname.endsWith('/responses/upload'))
    await send.click()
    const receipt = await (await submitted).json()
    expect(receipt).toMatchObject({ disposition: 'released', responseId: expect.any(String) })
    await expect(form.getByRole('heading', { name: 'Attachments received' })).toBeVisible()
    const stored = async () => {
      const check = await page.request.get('/__test/attachment-count', {
        params: { flowId, responseId: receipt.responseId }, headers: devKeyHeaders,
      })
      expect(check.status()).toBe(200)
      return await check.json()
    }
    expect(await stored()).toEqual({ count: 2 })

    await page.goto(`/app/flows/${flowId}/inbox`)
    await page.getByRole('button', { name: 'Open 2 attachments' }).click()
    const downloadPdf = page.getByRole('link', { name: 'Download invoice.pdf' })
    const downloadJpeg = page.getByRole('link', { name: 'Download photo.jpg' })
    await expect(downloadJpeg).toBeVisible()
    const redirect = page.waitForResponse(response => response.status() === 302 && new URL(response.url()).pathname.endsWith('/link'))
    const saved = page.waitForEvent('download')
    await downloadPdf.click()
    const download = await saved
    expect(download.suggestedFilename()).toBe('invoice.pdf')
    expect(await readFile((await download.path())!)).toEqual(pdf.buffer)
    const signed = (await redirect).headers().location
    expect(new URL(signed, publicLink).searchParams.has('signature')).toBe(true)
    expect((await respondent.request.get(new URL(signed, publicLink).href)).status()).toBe(401)
    await expect.poll(async () => (await page.request.get(signed)).status(), { timeout: 70_000, intervals: [5000] }).toBe(404)

    const freshPath = (await page.request.get((await downloadJpeg.getAttribute('href'))!, { maxRedirects: 0 })).headers().location
    expect(await (await page.request.get(freshPath)).body()).toEqual(jpeg.buffer)
    const erase = await page.request.delete('/api/app/responses/' + receipt.responseId, { headers: appHeaders })
    expect(erase.status(), await erase.text()).toBe(204)
    expect((await page.request.get(freshPath)).status()).toBe(404)
    expect(await stored()).toEqual({ count: 0 })
    await page.reload()
    await expect(page.getByText('No released submissions match these filters.')).toBeVisible()
  } finally { await respondent.close() }
})
