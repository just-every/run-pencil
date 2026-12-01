import { contract } from './contract'
import { expect } from './fixtures'
import { signInEmptyWorkspace } from './authoring-helpers'
import { logo } from './brand-helpers'
import type { BuilderDraft } from '../../src/core/app/api'

contract('A11Y-002', 'fixes image alt text and low contrast from the checklist, then publishes', async ({ page, browser, extraHTTPHeaders }, info) => {
  info.setTimeout(90_000)
  await signInEmptyWorkspace(page)
  const slug = `accessible-checklist-${info.project.name}-${crypto.randomUUID()}`
  const created = await page.request.post('/api/app/flows', { data: { title: 'Accessible checklist', slug } })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: string }
  const base = `/api/app/flows/${id}`
  const draft = async () => await (await page.request.get(base + '/draft')).json() as BuilderDraft
  for (const step of [
    { kind: 'question', questionType: 'short_text', prompt: 'What is shown in the image?' },
    { kind: 'question', questionType: 'short_text', prompt: 'Any other feedback?' },
    { kind: 'completion', questionType: null, prompt: 'Thank you.' },
  ]) expect((await page.request.post(base + '/draft/steps', { data: { expectedVersion: (await draft()).flow.draftVersion, step } })).status()).toBe(201)
  await page.goto(`/app/flows/${id}/builder`)
  const editor = page.getByRole('complementary', { name: 'Step settings' })
  const checklist = page.getByRole('region', { name: 'Accessibility checklist' })
  const steps = page.getByRole('complementary', { name: 'Flow steps' })
  const publish = page.getByRole('button', { name: 'Publish', exact: true })
  const settings = editor.getByText('Question image and accent', { exact: true })
  const save = async () => {
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(publish).toBeEnabled()
  }

  await expect(editor.getByLabel('Prompt')).toHaveValue('What is shown in the image?')
  await settings.click()
  await editor.getByLabel('Question image', { exact: false }).first().setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: logo })
  const alt = editor.getByLabel('Question image alt text', { exact: true })
  await expect(alt).toBeEnabled()
  await save()
  await expect(checklist.getByText(/Add alt text/)).toBeVisible()

  await steps.getByRole('button', { name: /Any other feedback\?/ }).click()
  await settings.click()
  const accent = editor.getByRole('textbox', { name: /Question accent/ })
  await accent.fill('#b7b7b7')
  await editor.getByLabel('Question image', { exact: false }).first().setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: logo })
  await alt.fill('The mark to consider for the follow-up')
  await save()
  await expect(checklist.getByText(/2\.01:1 contrast/)).toBeVisible()
  await publish.click()
  await expect(page.getByRole('alert')).toHaveText('Fix the blocking accessibility issues before publishing.')
  await expect(checklist).toBeFocused()

  await checklist.getByRole('link', { name: 'Fix What is shown in the image?' }).press('Enter')
  await expect(alt).toBeFocused()
  await alt.fill('The studio mark')
  await save()
  await expect(checklist.getByText(/Add alt text/)).toHaveCount(0)

  await checklist.getByRole('link', { name: 'Fix Any other feedback?' }).press('Enter')
  await expect(accent).toBeFocused()
  await accent.fill('#183048')
  await save()
  await page.getByText('Publication options', { exact: true }).click()
  await expect(checklist.getByText('No issues found by the draft checks.')).toBeVisible()

  await editor.getByText('Video', { exact: true }).click()
  const video = editor.getByLabel('Video URL')
  await video.fill('https://youtu.be/abcdefghijk')
  await save()
  await expect(checklist.getByText(/accurate captions/)).toBeVisible()
  await checklist.getByRole('link', { name: 'Review Any other feedback?' }).press('Enter')
  await expect(video).toBeFocused()
  await publish.click()
  await expect(page.getByText('Published. New visitors see this version.')).toBeVisible()

  const respondent = await browser.newPage({ viewport: page.viewportSize()!, extraHTTPHeaders })
  try {
    const thirdParty: string[] = []
    const origin = new URL(page.url()).origin
    respondent.on('request', request => {
      const url = new URL(request.url())
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) thirdParty.push(url.href)
    })
    await respondent.goto(`${origin}/f/${slug}`)
    const image = respondent.getByRole('img', { name: 'The studio mark' })
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    await respondent.getByRole('button', { name: 'Continue', exact: true }).click()
    const prompt = respondent.getByRole('heading', { name: 'Any other feedback?' })
    await expect(prompt).toHaveCSS('color', 'rgb(24, 48, 72)')
    await expect(prompt).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    expect(thirdParty).toEqual([])

    const workspace = await page.request.get('/api/app/workspace').then(response => response.json())
    expect((await page.request.put('/api/app/workspace', { data: {
      timeZone: workspace.timeZone, sendingWindowStart: workspace.sendingWindowStart,
      sendingWindowEnd: workspace.sendingWindowEnd, embedAllowedOrigins: [origin],
    } })).status()).toBe(200)
    const password = 'Synthetic browser form password'
    expect((await page.request.put(base + '/access', { data: {
      expectedVersion: (await draft()).flow.draftVersion, rule: { mode: 'password', password },
    } })).status()).toBe(200)
    expect((await page.request.post(base + '/publish', { data: { expectedVersion: (await draft()).flow.draftVersion } })).status()).toBe(201)
    await respondent.route('**/checklist-embed-host', route => route.fulfill({
      contentType: 'text/html', body: `<iframe title="Feedback" src="${origin}/embed/${slug}"></iframe>`,
    }))
    await respondent.goto(`${origin}/checklist-embed-host`)
    const frame = respondent.frameLocator('iframe')
    await expect(frame.getByRole('heading', { name: 'Access to Accessible checklist' })).toBeFocused()
    await frame.getByLabel('Form password').fill(password)
    await frame.getByRole('button', { name: 'Open form', exact: true }).click()
    await expect(frame.getByRole('heading', { name: 'What is shown in the image?' })).toBeVisible()
    const firstImage = frame.getByRole('img', { name: 'The studio mark' })
    await expect.poll(() => firstImage.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    await frame.getByRole('button', { name: 'Continue', exact: true }).click()
    const secondImage = frame.getByRole('img', { name: 'The mark to consider for the follow-up' })
    await expect.poll(() => secondImage.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    expect(await respondent.evaluate(() => document.querySelector('iframe')!.contentDocument)).toBeNull()
    expect(thirdParty).toEqual([])
  } finally {
    await respondent.close()
  }
})
