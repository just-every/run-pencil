import type { Locator } from '@playwright/test'
import { ulid } from 'ulid'
import type { BuilderDraft } from '../../src/core/app/api'
import { addStep, signInEmptyWorkspace } from './authoring-helpers'
import { browserLogo } from './brand-helpers'
import { contract } from './contract'
import { expect } from './fixtures'

async function expectLoadedImage(scope: Locator, alt: string, origin: string) {
  const image = scope.getByAltText(alt, { exact: true })
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  expect(await image.evaluate((img: HTMLImageElement) => new URL(img.currentSrc).origin)).toBe(origin)
}

contract('FIELD-005', 'publishes labeled image choices after alt text is supplied and loads video only after Play', async ({ page, browser }, info) => {
  info.setTimeout(60_000)
  await signInEmptyWorkspace(page)
  const origin = new URL(page.url()).origin
  const slug = `image-choices-${ulid().toLowerCase()}`
  await page.getByRole('button', { name: 'Blank flow', exact: true }).click()
  await page.getByLabel('Flow name').fill('Image choice feedback')
  await page.getByLabel('Public link', { exact: true }).fill(slug)
  await page.getByRole('button', { name: 'Create draft flow' }).click()
  const editor = page.getByRole('complementary', { name: 'Step settings' })
  const rail = page.getByRole('complementary', { name: 'Flow steps' })
  const save = async () => {
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
    await expect(page.getByText('Unsaved step changes.', { exact: false })).toBeHidden()
  }
  await addStep(rail, 'Add question')
  const flowId = /flows\/([^/]+)\//.exec(page.url())![1]
  const api = `/api/app/flows/${flowId}`
  const prompt = 'Which design should we print?'
  await editor.getByLabel('Prompt', { exact: true }).fill(prompt)
  await editor.getByLabel('Question type', { exact: true }).selectOption('single_choice')
  await editor.getByLabel('Required response', { exact: true }).check()
  for (const [index, label] of ['Classic', 'Bold'].entries()) {
    await editor.getByRole('button', { name: 'Choice', exact: true }).click()
    await editor.getByLabel(`Choice ${index + 1} label`, { exact: true }).fill(label)
  }
  await editor.getByText('Question image', { exact: true }).click()
  await editor.getByLabel('Question image file', { exact: true }).setInputFiles({
    name: 'design.png', mimeType: 'image/png', buffer: await browserLogo(page),
  })
  await expect(editor.getByLabel('Question image alt text', { exact: true })).toHaveValue('')
  await editor.locator('.choice-editor-row').filter({ has: page.getByLabel('Choice 2 label', { exact: true }) }).getByText('Advanced', { exact: true }).click()
  await editor.getByLabel('Choice 2 image file', { exact: true }).setInputFiles({
    name: 'bold.jpg', mimeType: 'image/jpeg', buffer: await browserLogo(page, 'image/jpeg'),
  })
  await expect(editor.getByLabel('Choice 2 image alt text', { exact: true })).toHaveValue('')
  await editor.getByText('Video', { exact: true }).click()
  await editor.getByLabel('Video URL', { exact: true }).fill('https://www.youtube.com/watch?v=pencilvid01')
  await save()

  await addStep(rail, 'Add completion screen')
  await editor.getByLabel('Prompt', { exact: true }).fill('Design preference recorded.')
  await save()
  const publish = page.getByRole('button', { name: 'Publish', exact: true })
  const rejection = page.waitForResponse(response => new URL(response.url()).pathname === `${api}/publish` && response.request().method() === 'POST')
  await publish.click()
  expect((await rejection).status()).toBe(400)
  const error = page.getByRole('alert')
  await expect(error).toContainText('Question image needs alt text.')
  await expect(error).toContainText('Image for choice “Bold” needs alt text.')
  expect((await page.request.get(`/api/public/flows/${slug}`)).status()).toBe(404)

  await rail.getByRole('button', { name: /Which design should we print/ }).click()
  const questionAlt = 'Two print designs side by side'
  const choiceAlt = 'Thick black lettering on white'
  await editor.getByText('Question image', { exact: true }).click()
  await editor.getByLabel('Question image alt text', { exact: true }).fill(questionAlt)
  await editor.locator('.choice-editor-row').filter({ has: page.getByLabel('Choice 2 label', { exact: true }) }).getByText('Advanced', { exact: true }).click()
  await editor.getByLabel('Choice 2 image alt text', { exact: true }).fill(choiceAlt)
  await save()
  const draft: BuilderDraft = await (await page.request.get(`${api}/draft`)).json()
  const choice = draft.choices.find(option => option.label === 'Bold')!
  expect(choice.image?.alt).toBe(choiceAlt)

  await page.getByRole('button', { name: 'Preview draft', exact: true }).click()
  const preview = page.getByRole('region', { name: 'Draft preview', exact: true })
  await expectLoadedImage(preview, questionAlt, origin)
  await expectLoadedImage(preview, choiceAlt, origin)
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await publish.click()
  await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()

  const respondent = await browser.newPage({ baseURL: origin, viewport: page.viewportSize()! })
  try {
    const external: string[] = []
    const embed = 'https://www.youtube-nocookie.com/embed/pencilvid01?autoplay=1'
    respondent.on('request', request => {
      const url = new URL(request.url())
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) external.push(url.href)
    })
    await respondent.route('https://www.youtube-nocookie.com/**', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><html lang="en"><title>Test player</title><p>Test player loaded</p></html>',
    }))
    const publicApi = `/api/public/flows/${slug}`
    const viewed = respondent.waitForResponse(response => new URL(response.url()).pathname === `${publicApi}/views` && response.request().method() === 'POST')
    await respondent.goto(`/f/${slug}`)
    expect((await viewed).ok()).toBe(true)
    const started = Date.now()
    const form = respondent.locator('.respondent-shell[data-hydrated=true]')
    await expectLoadedImage(form, questionAlt, origin)
    await expectLoadedImage(form, choiceAlt, origin)
    const classic = form.getByRole('radio', { name: 'Classic', exact: true })
    const bold = form.getByRole('radio', { name: /Bold/ })
    await expect(bold).toHaveAccessibleName(`${choiceAlt} Bold`)
    await classic.press('ArrowDown')
    await expect(bold).toBeFocused()
    await expect(bold).toHaveAttribute('aria-checked', 'true')

    await expect(form.locator('iframe')).toHaveCount(0)
    expect(external).toEqual([])
    await form.getByRole('button', { name: 'Play video', exact: true }).press('Space')
    await expect(form.frameLocator('iframe').getByText('Test player loaded')).toBeVisible()
    expect(external).toEqual([embed])

    // Let Pencil's ordinary response-admission timer elapse.
    const remaining = 3200 - (Date.now() - started)
    if (remaining > 0) await respondent.waitForTimeout(remaining)
    const submitted = respondent.waitForResponse(response => new URL(response.url()).pathname === `${publicApi}/responses` && response.request().method() === 'POST')
    await form.getByRole('button', { name: 'Submit response', exact: true }).press('Enter')
    expect(await (await submitted).json()).toMatchObject({ disposition: 'released' })
    await expect(form.getByRole('heading', { name: 'Design preference recorded.' })).toBeVisible()
    const ledger = await (await page.request.get(`${api}/ledger`)).json()
    expect(ledger.responses).toHaveLength(1)
    expect(ledger.responses[0].answers).toEqual([expect.objectContaining({ stepId: choice.stepId, value: choice.id })])
  } finally {
    await respondent.close()
  }
})
