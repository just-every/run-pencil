import manifest from '../../seed.json' with { type: 'json' }
import type { BuilderDraft } from '../../src/core/app/api'
import { signInEmptyWorkspace } from './authoring-helpers'
import { contract } from './contract'
import { expect, test } from './fixtures'

contract('LOGIC-004', 'authors, previews and submits a graded quiz and reads its score and correctness in Results', async ({ page }, info) => {
  test.setTimeout(90_000)
  page.setDefaultTimeout(12_000)
  await signInEmptyWorkspace(page)
  const slug = `quiz-${info.project.name}-${Date.now()}`
  const call = async <T,>(path: string, data?: unknown) => {
    const response = await page.request.fetch(path, data === undefined ? {} : { method: 'POST', data })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json() as Promise<T>
  }
  const { id } = await call<{ id: string }>('/api/app/flows', { title: 'Colour quiz', slug })
  const base = `/api/app/flows/${id}`
  const read = () => call<BuilderDraft>(`${base}/draft`)
  await call(`${base}/draft/steps`, { expectedVersion: (await read()).flow.draftVersion,
    step: { kind: 'question', questionType: 'single_choice', required: true, prompt: 'Which colour is the sky?', choices: [{ value: 'blue', label: 'Blue' }, { value: 'green', label: 'Green' }] },
  })
  const [question] = (await read()).steps
  const passPrompt = `You passed the quiz with {{${question.id}}}`
  for (const step of [
    { kind: 'completion', questionType: null, prompt: 'Here is your result' },
    { kind: 'completion', questionType: null, prompt: passPrompt },
  ]) await call(`${base}/draft/steps`, { expectedVersion: (await read()).flow.draftVersion, step })

  await page.goto(`/app/flows/${id}/builder`)
  await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
  await page.getByText('Publication options', { exact: true }).click()
  await page.locator('summary').filter({ hasText: /^Quiz scoring$/ }).click()
  await page.getByLabel('Quiz type', { exact: true }).selectOption('graded')
  await page.getByLabel('Pass mark in points', { exact: true }).fill('2')
  await page.getByLabel('Question to score', { exact: true }).selectOption({ label: 'Which colour is the sky?' })
  await page.getByRole('button', { name: 'Add scoring', exact: true }).click()
  const blue = page.getByRole('group', { name: 'Blue', exact: true })
  await blue.getByRole('radio', { name: 'Correct answer', exact: true }).check()
  await blue.getByLabel('Points', { exact: true }).fill('2')
  await page.getByLabel('Feedback for correct answers', { exact: true }).fill('Blue is correct.')
  await page.getByRole('button', { name: 'Add outcome rule', exact: true }).click()
  await page.getByLabel('Completion screen', { exact: true }).selectOption({ label: passPrompt })
  await page.getByRole('button', { name: 'Save quiz settings', exact: true }).click()
  await expect(page.getByText('Quiz settings saved. Publish to apply them.', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Preview draft', exact: true }).click()
  const preview = page.getByRole('region', { name: 'Draft preview', exact: true })
  await preview.getByRole('radio', { name: 'Blue', exact: true }).check()
  await preview.getByRole('button', { name: 'Continue preview', exact: true }).click()
  await expect(preview.getByRole('heading', { name: 'You passed the quiz with Blue', exact: true })).toBeVisible()
  await expect(preview.getByRole('region', { name: 'Quiz result', exact: true })).toContainText('Blue is correct.')
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Share this flow', exact: true })).toBeVisible()

  const loaded = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/views') && response.request().method() === 'POST' && response.ok())
  await page.goto(`/f/${slug}`)
  await page.getByRole('radio', { name: 'Blue', exact: true }).check()
  const { loadTime } = await (await loaded).json() as { loadTime: string }
  const at = Number(loadTime.split('.')[1])
  await expect.poll(() => Date.now() - at).toBeGreaterThanOrEqual(manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000)
  await page.getByRole('button', { name: 'Submit response', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'You passed the quiz with Blue', exact: true })).toBeVisible()
  const result = page.getByRole('region', { name: 'Quiz result', exact: true })
  await expect(result).toContainText('2 points')
  await expect(result).toContainText('Blue is correct.')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.goto(`/app/flows/${id}/results`)
  const report = page.getByRole('region', { name: 'Quiz results', exact: true })
  await expect(report).toContainText('Pass rate 100.0% (1 of 1, pass mark 2 points)')
  await expect(report).toContainText('Which colour is the sky? · 1 of 1 correct')
  const crosstab = page.getByRole('region', { name: 'Cross two answers', exact: true })
  await crosstab.getByRole('combobox', { name: 'Rows', exact: true }).selectOption('quiz:score')
  await crosstab.getByRole('combobox', { name: 'Columns', exact: true }).selectOption('quiz:outcome')
  await crosstab.getByRole('button', { name: 'Cross', exact: true }).click()
  await expect(crosstab.getByRole('cell', { name: 'suppressed', exact: true })).toBeVisible()
})
