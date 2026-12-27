import { expect, type Page, type Request } from '@playwright/test'

/** Compare alternatives while the original template and draft details stay selected. */
export async function compareTemplatePaths(page: Page) {
  const search = page.getByLabel('Search templates', { exact: true })
  const category = page.getByLabel('Template category', { exact: true })
  const title = page.getByLabel('Flow name', { exact: true })
  const link = page.getByLabel('Public link', { exact: true })
  const selected = page.getByRole('group', { name: 'Flow templates' }).getByRole('button', { pressed: true })
  const original = await selected.innerText()
  await title.fill('Studio print pickup')
  await link.fill('studio-print-pickup')
  const preview = page.getByRole('dialog')
  const button = (name: string) => preview.getByRole('button', { name, exact: true })
  const launch = page.getByRole('button', { name: 'Preview Prototype feedback', exact: true })
  const improve = preview.getByRole('textbox', { name: 'What should we improve?' })
  let writes = 0
  const countWrites = (request: Request) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes++ }
  page.on('request', countWrites)
  try {
    await category.selectOption('Product research')
    await search.fill('Prototype feedback')
    await search.press('Enter')
    await launch.press('Enter')
    await expect(preview).toHaveAccessibleName('Prototype feedback')
    await expect(preview.getByRole('radio', { checked: true })).toHaveCount(0)
    await button('Continue').click()
    await expect(preview.getByRole('alert')).toContainText('Please answer this question')
    await expect(preview.getByRole('radio', { name: 'Positive' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(preview.getByText('Question 2 of 2 · Optional')).toBeVisible()
    await improve.fill('Make the stencil wider.')
    await button('Back').click()
    await preview.getByRole('radio', { name: 'Positive' }).click()
    await button('Continue').click()
    await expect(preview.getByRole('textbox', { name: 'What should we keep doing?' })).toHaveValue('')
    await expect(improve).toHaveCount(0)
    await button('Back').click()
    await preview.getByRole('radio', { name: 'Needs attention' }).click()
    await button('Continue').click()
    await expect(improve).toHaveValue('')
    await button('Preview ending').click()
    await expect(preview.getByRole('heading', { name: 'Thank you. Your response has been received.' })).toBeVisible()
    await expect(preview.getByText('No response was recorded.')).toBeVisible()
    await button('Start over').click()
    await expect(preview.getByText('Question 1 of 2 · Required')).toBeVisible()
    await expect(preview.getByRole('radio', { checked: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(launch).toBeFocused()
    await expect(search).toHaveValue('Prototype feedback')
    await expect(category).toHaveValue('Product research')

    // The same score takes the rule on one scale and the default on the other.
    await category.selectOption('All categories')
    for (const [name, followUp] of [
      ['Training satisfaction', 'What worked well for you?'],
      ['Booking effort', 'What made this difficult or disappointing?'],
    ]) {
      await search.fill(name)
      await page.getByRole('button', { name: `Preview ${name}`, exact: true }).click()
      await preview.getByRole('radio', { name: /^4, / }).click()
      await button('Continue').click()
      await expect(preview.getByRole('textbox', { name: followUp })).toBeVisible()
      await button('Close preview').click()
      await expect(preview).toHaveCount(0)
    }
    await search.fill('')
    await expect(selected).toHaveText(original)
    await expect(title).toHaveValue('Studio print pickup')
    await expect(link).toHaveValue('studio-print-pickup')
    expect(writes).toBe(0)
  } finally {
    page.off('request', countWrites)
  }
}
