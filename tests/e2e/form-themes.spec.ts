import { readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { contract } from './contract'
import { signInEmptyWorkspace } from './authoring-helpers'

const presets = [
  { name: 'Lavender studio', fonts: ['sans', 'serif'], computedFonts: ['DM Sans', 'DM Serif Display'],
    colors: ['#231137', '#3c225d', '#562571', '#ffffff', '#f3e7ff'],
    computedColors: ['rgb(35, 17, 55)', 'rgb(60, 34, 93)', 'rgb(86, 37, 113)', 'rgb(255, 255, 255)', 'rgb(243, 231, 255)'],
    desktop: 'left', phone: 'above', area: ['"image content"', '"image" "content"'], brightness: '-25', filter: 'brightness(0.75)' },
  { name: 'Field notes', fonts: ['serif', 'custom'], computedFonts: ['DM Serif Display', 'Form Theme Upload'],
    colors: ['#d2f0e8', '#edf8e5', '#e5c144', '#261702', '#183421'],
    computedColors: ['rgb(210, 240, 232)', 'rgb(237, 248, 229)', 'rgb(229, 193, 68)', 'rgb(38, 23, 2)', 'rgb(24, 52, 33)'],
    desktop: 'right', phone: 'backdrop', area: ['"content image"', '"content"'], brightness: '20', filter: 'brightness(1.2)' },
]
const colorFields = ['Question colour', 'Answer colour', 'Button colour', 'Button text colour', 'Background colour']

async function backgroundImage(page: Page, theme: typeof presets[number]) {
  const encoded = await page.evaluate(([paper, ink]) => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 240
    const context = canvas.getContext('2d')!
    context.fillStyle = paper
    context.fillRect(0, 0, 320, 240)
    context.fillStyle = ink
    context.fillRect(40, 30, 140, 180)
    return canvas.toDataURL('image/png').split(',')[1]
  }, [theme.colors[4], theme.colors[0]])
  return Buffer.from(encoded, 'base64')
}

async function createTheme(page: Page, theme: typeof presets[number], image: Buffer) {
  await page.getByText('Form design', { exact: true }).click()
  await page.getByRole('combobox', { name: 'Theme library', exact: true }).selectOption('new')
  await page.getByLabel('Theme name').fill(theme.name)
  await page.getByRole('combobox', { name: 'Question font', exact: true }).selectOption(theme.fonts[0])
  await page.getByRole('combobox', { name: 'Answer and button font', exact: true }).selectOption(theme.fonts[1])
  for (const [index, label] of colorFields.entries()) await page.getByLabel(label, { exact: true }).fill(theme.colors[index])
  await page.getByRole('combobox', { name: 'Question layout on desktop', exact: true }).selectOption(theme.desktop)
  await page.getByRole('combobox', { name: 'Question layout on phone', exact: true }).selectOption(theme.phone)
  await page.getByLabel('Image brightness').fill(theme.brightness)
  await page.getByLabel('Horizontal focal point').fill('35')
  await page.getByLabel('Vertical focal point').fill('65')
  await page.getByLabel('Background image', { exact: true }).setInputFiles({ name: 'theme.png', mimeType: 'image/png', buffer: image })
  if (theme.fonts.includes('custom')) {
    await page.getByLabel('Custom font (WOFF2)', { exact: true }).setInputFiles({
      name: 'dm-sans.woff2', mimeType: 'font/woff2', buffer: await readFile('public/fonts/dm-sans-latin-400-normal.woff2'),
    })
  }
  await page.getByRole('button', { name: 'Save theme', exact: true }).click()
  await expect(page.getByText('Theme saved.', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Form theme', exact: true }).selectOption({ label: theme.name })
  await page.getByRole('button', { name: 'Apply theme' }).click()
  await expect(page.getByText('Theme applied to draft.', { exact: true })).toBeVisible()
}

async function checkTheme(page: Page, theme: typeof presets[number], phone: boolean, preview = false) {
  const surface = page.locator('[data-form-theme]')
  const heading = surface.getByRole('heading', { name: 'How was your visit?', exact: true })
  const answer = surface.getByRole('radio', { name: 'Great', exact: true })
  const button = surface.getByRole('button', { name: preview ? 'Continue preview' : 'Continue', exact: true })
  await expect(heading).toHaveCSS('color', theme.computedColors[0])
  await expect(heading).toHaveCSS('font-family', new RegExp(theme.computedFonts[0]))
  await expect(answer).toHaveCSS('color', theme.computedColors[1])
  await expect(answer).toHaveCSS('background-color', theme.computedColors[4])
  await expect(answer).toHaveCSS('font-family', new RegExp(theme.computedFonts[1]))
  await expect(button).toHaveCSS('background-color', theme.computedColors[2])
  await expect(button).toHaveCSS('color', theme.computedColors[3])
  await expect(button).toHaveCSS('font-family', new RegExp(theme.computedFonts[1]))
  await expect(surface).toHaveCSS('background-color', theme.computedColors[4])
  await expect(surface.locator('.theme-screen')).toHaveCSS('grid-template-areas', theme.area[Number(phone)])
  const image = surface.locator('.theme-screen-image')
  await expect(image).toHaveCSS('background-image', /\/api\/(?:app|public)\/brand\/themes\/.+\/image/)
  await expect(image).toHaveCSS('background-position', '35% 65%')
  await expect(image).toHaveCSS('filter', theme.filter)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

async function checkAccessibility(page: Page) {
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  const viewport = page.viewportSize()!
  await page.setViewportSize({ ...viewport, width: 320 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.setViewportSize(viewport)
}

contract('BRAND-002', 'two themes render in the builder and on published forms with distinct responsive styles and same-origin assets', async ({ page, browser }, info) => {
  test.setTimeout(150_000)
  page.setDefaultTimeout(12_000)
  const phone = info.project.name === 'mobile'
  const suffix = crypto.randomUUID().slice(0, 8)
  const themes = presets.map(theme => ({ ...theme, name: `${theme.name} ${suffix}` }))
  const origin = new URL(process.env.PENCIL_E2E_BASE_URL!).origin
  const headers = { Origin: origin }
  await signInEmptyWorkspace(page)
  const forms: { id: string; slug: string; image: Buffer }[] = []
  for (const theme of themes) {
    const slug = `themed-${crypto.randomUUID()}`
    const response = await page.request.post('/api/app/flows', { headers, data: { title: theme.name, slug, template: 'feedback' } })
    expect(response.status()).toBe(201)
    const form = await response.json() as { id: string; slug: string }
    const image = await backgroundImage(page, theme)
    forms.push({ ...form, image })
    await page.goto(`/app/flows/${form.id}/builder`)
    await createTheme(page, theme, image)
    await page.getByRole('button', { name: 'Preview draft', exact: true }).click()
    await checkTheme(page, theme, phone, true)
    await page.getByRole('button', { name: 'Close preview', exact: true }).click()
    await page.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()
  }

  const respondent = await browser.newContext({
    baseURL: origin, viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    extraHTTPHeaders: { 'CF-Connecting-IP': `198.18.${parseInt(suffix.slice(0, 2), 16)}.${parseInt(suffix.slice(2, 4), 16)}` },
  })
  try {
    const publicPage = await respondent.newPage()
    for (const [index, form] of forms.entries()) {
      const requests: string[] = []
      const collect = (request: { url: () => string }) => requests.push(request.url())
      publicPage.on('request', collect)
      const imageLoaded = publicPage.waitForResponse(response => response.url().includes('/api/public/brand/themes/') && response.url().endsWith('/image'), { timeout: 12_000 })
      await publicPage.goto(`/f/${form.slug}`)
      const imageResponse = await imageLoaded
      expect(imageResponse.ok()).toBe(true)
      expect((await imageResponse.body()).equals(form.image)).toBe(true)
      await checkTheme(publicPage, themes[index], phone)
      await publicPage.evaluate(() => document.fonts.ready)
      if (themes[index].fonts.includes('custom')) {
        expect(await publicPage.evaluate(() => [...document.fonts].some(font => font.family.replaceAll('"', '') === 'Form Theme Upload' && font.status === 'loaded'))).toBe(true)
        expect(requests.some(url => url.endsWith('/font'))).toBe(true)
      }
      expect(requests.length).toBeGreaterThan(0)
      expect(requests.filter(url => new URL(url).origin !== origin)).toEqual([])
      publicPage.off('request', collect)
      await checkAccessibility(publicPage)
    }

    const dark = forms[1]
    await publicPage.goto(`/embed/${dark.slug}`)
    await checkTheme(publicPage, themes[1], phone)
    const closed = await page.request.post(`/api/app/flows/${dark.id}/close`, { headers, data: {} })
    expect(closed.ok()).toBe(true)
    await publicPage.goto(`/f/${dark.slug}`)
    await expect(publicPage.getByRole('heading', { name: 'This feedback flow is closed.', exact: true })).toHaveCSS('color', themes[1].computedColors[0])
    await expect(publicPage.locator('.theme-screen')).toHaveCSS('grid-template-areas', '"image" "content"')
    await checkAccessibility(publicPage)

    await page.goto(`/app/flows/${forms[0].id}/builder`)
    await page.getByText('Form design', { exact: true }).click()
    await page.getByRole('combobox', { name: 'Theme library', exact: true }).selectOption({ label: themes[0].name })
    await page.getByLabel('Button colour', { exact: true }).fill('#ffffff')
    await page.getByLabel('Button text colour', { exact: true }).fill('#b7b7b7')
    await page.getByRole('button', { name: 'Save theme', exact: true }).click()
    await expect(page.getByText('Theme saved.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: /Question screen: Button text and button has 2\.01:1 contrast/ })).toBeVisible()
    await page.getByLabel('Button colour', { exact: true }).fill(themes[0].colors[2])
    await page.getByLabel('Button text colour', { exact: true }).fill(themes[0].colors[3])
    await page.getByLabel('Question colour', { exact: true }).fill('#1a4c38')
    await page.getByRole('button', { name: 'Save theme', exact: true }).click()
    await expect(page.getByText('Theme saved.', { exact: true })).toBeVisible()
    await expect(page.getByText('Unpublished changes', { exact: false })).toBeVisible()
    await publicPage.goto(`/f/${forms[0].slug}`)
    await checkTheme(publicPage, themes[0], phone)
    await page.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(page.getByText('Published. New visitors see this version.', { exact: true })).toBeVisible()
    await publicPage.reload()
    await expect(publicPage.getByRole('heading', { name: 'How was your visit?', exact: true })).toHaveCSS('color', 'rgb(26, 76, 56)')

    await page.getByRole('button', { name: 'Edit steps', exact: true }).click()
    await page.getByText('Publication options', { exact: true }).click()
    await page.getByRole('button', { name: 'Save as team template' }).click()
    const templateName = `Themed template ${crypto.randomUUID().slice(0, 8)}`
    await page.getByLabel('Template name', { exact: true }).fill(templateName)
    await page.getByRole('button', { name: 'Save template', exact: true }).click()
    await expect(page.getByText('Team template saved. Find it under New flow.')).toBeVisible()
    await page.getByRole('link', { name: 'All flows', exact: true }).click()
    await page.getByRole('button', { name: 'New flow', exact: true }).click()
    await page.getByLabel('Workspace template').selectOption({ label: templateName })
    await page.getByRole('button', { name: 'Create draft flow' }).click()
    await expect(page.getByRole('heading', { name: templateName, exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Preview draft', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Draft preview' }).getByRole('heading', { name: 'How was your visit?', exact: true })).toHaveCSS('color', 'rgb(26, 76, 56)')
  } finally {
    await respondent.close()
  }
})
