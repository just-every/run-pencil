import { expect } from './fixtures'
import { contract } from './contract'
import { appHeaders } from './api-headers'
import { signInEmptyWorkspace } from './authoring-helpers'
import { openStateDatabase, stateDatabaseFile } from './state-database'
import type { BuilderDraft } from '../../src/core/app/api'

contract('AGENT-008', 'Results lets an operator approve a suggested edit, share the respondent link, and choose a winner', async ({ page, browser }, info) => {
  info.setTimeout(60_000)
  await signInEmptyWorkspace(page)
  async function call<T>(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST'): Promise<T> {
    const response = await page.request.fetch(path, { method, headers: appHeaders, ...(data === undefined ? {} : { data }) })
    const body = await response.text()
    expect(response.ok(), `${path}: ${body}`).toBe(true)
    return body ? JSON.parse(body) : undefined
  }

  const title = 'Delivery feedback study'
  const slug = `delivery-feedback-${info.project.name}-${Date.now()}`
  const flow = await call<{ id: string }>('/api/app/flows', { title, slug })
  const root = `/api/app/flows/${flow.id}`
  const draft = () => call<BuilderDraft>(root + '/draft')
  const publish = async () => (await call<{ revision: { id: string } }>(root + '/publish', { expectedVersion: (await draft()).flow.draftVersion })).revision.id
  const prompt = 'Describe every part of the delivery'
  const thanks = 'Your feedback was received'
  for (const step of [
    { kind: 'question', questionType: 'long_text', prompt, required: true },
    { kind: 'completion', questionType: null, prompt: thanks },
  ]) await call(root + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
  const question = (await draft()).steps[0]
  const baseline = await publish()

  // Seed historical drop-off counts. The Worker journey proves these counts from real starts and expiration.
  const db = openStateDatabase(stateDatabaseFile(process.env.PENCIL_MIGRATION_STATE!))
  try {
    const now = new Date().toISOString()
    db.prepare('INSERT INTO revision_step_metric_counters (id, revision_id, step_stable_id, reached, dropped, created_at, updated_at) VALUES (?, ?, ?, 10, 8, ?, ?)')
      .run('drop-off-' + baseline, baseline, question.id, now, now)
  } finally { db.close() }

  await page.goto(`/app/flows/${flow.id}/results`)
  const panel = page.getByRole('region', { name: 'Completion A/B tests' })
  await expect(panel.getByText(`Make “${prompt}” optional.`, { exact: false })).toBeVisible()
  await expect(panel.getByText(/8 of 10 sessions/)).toBeVisible()
  await expect(panel.getByRole('link', { name: 'Open builder' })).toHaveAttribute('href', `/app/flows/${flow.id}/builder`)

  await call(root + '/draft', { stepId: question.id, prompt, required: false, expectedVersion: (await draft()).flow.draftVersion }, 'PUT')
  const variant = await publish()
  await page.reload()
  await panel.getByLabel('Published variant').selectOption(variant)
  await panel.getByLabel('Starts per revision').fill('2')
  await panel.getByLabel('Minutes to complete after starting').fill('1')
  await panel.getByRole('button', { name: 'Approve and start experiment' }).click()
  const link = panel.getByRole('link', { name: 'Open experiment link' })
  await expect(link).toBeVisible()
  const path = (await link.getAttribute('href'))!
  expect(path).toMatch(/\/f\/delivery-feedback-.*\?completion-experiment=/)

  const experimentId = new URL(path, process.env.PENCIL_E2E_BASE_URL!).searchParams.get('completion-experiment')!
  const otherCompany = await browser.newPage({ baseURL: process.env.PENCIL_E2E_BASE_URL })
  try {
    await signInEmptyWorkspace(otherCompany)
    const reportPath = root + '/completion-experiments'
    expect((await otherCompany.request.get(reportPath)).status()).toBe(404)
    expect((await otherCompany.request.post(reportPath, { headers: appHeaders, data: {
      baselineRevisionId: baseline, variantRevisionId: variant, questionId: question.id, startsPerVariant: 2, windowMinutes: 1,
    } })).status()).toBe(404)
    expect((await otherCompany.request.post(`${reportPath}/${experimentId}/winner`, { headers: appHeaders, data: { revisionId: variant } })).status()).toBe(404)
  } finally { await otherCompany.close() }

  const respondent = await browser.newPage()
  try {
    await respondent.goto(new URL(path, process.env.PENCIL_E2E_BASE_URL!).href)
    await expect(respondent.getByRole('heading', { name: title })).toBeVisible()
    expect(await call(root + '/completion-experiments')).toMatchObject({
      experiments: [{ id: experimentId, baseline: { starts: 0 }, variant: { starts: 0 } }],
    })
    await respondent.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(respondent.getByRole('heading', { name: prompt })).toBeVisible()
    const required = await respondent.getByText('Required', { exact: true }).isVisible()
    if (required) await respondent.getByRole('textbox', { name: prompt }).fill('It arrived on time.')
    const shownAt = Date.now()
    await expect.poll(() => Date.now() - shownAt).toBeGreaterThan(3100)
    const sent = respondent.waitForResponse(response => response.url().endsWith(`/api/public/flows/${slug}/responses`) && response.request().method() === 'POST')
    await respondent.getByRole('button', { name: 'Submit response' }).click()
    expect(await (await sent).json()).toMatchObject({ disposition: 'released' })
    await expect(respondent.getByRole('heading', { name: thanks })).toBeVisible()

    for (let index = 0; index < 3; index += 1) {
      await call(`/api/public/flows/${slug}/sessions`, { deviceClass: 'desktop', source: 'direct', experimentId })
    }
    await page.reload()
    await expect(panel.getByText(/Enrollment is full/)).toBeVisible()

    // Leave Results before adjusting the native fixture so its concurrent reads have finished.
    await page.goto('/health')
    const cutoffDb = openStateDatabase(stateDatabaseFile(process.env.PENCIL_MIGRATION_STATE!))
    try {
      const past = new Date(Date.now() - 1000).toISOString()
      cutoffDb.prepare('UPDATE completion_experiment_sessions SET ends_at = ? WHERE experiment_id = ?').run(past, experimentId)
      cutoffDb.prepare('UPDATE completion_experiments SET stops_at = ? WHERE id = ?').run(past, experimentId)
    } finally { cutoffDb.close() }

    await page.goto(`/app/flows/${flow.id}/results`)
    await expect(panel.getByText(/95% Wilson interval/)).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await panel.getByLabel('Winning revision').selectOption(variant)
    await panel.getByRole('button', { name: 'Choose winner' }).click()
    await expect(panel.getByText(/Revision 2 won/)).toBeVisible()

    await respondent.reload()
    await respondent.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(respondent.getByRole('heading', { name: prompt })).toBeVisible()
    await expect(respondent.getByText('Required', { exact: true })).toHaveCount(0)
    await respondent.goto(new URL(`/f/${slug}?experiment=campaign-name`, process.env.PENCIL_E2E_BASE_URL!).href)
    await expect(respondent.getByRole('heading', { name: prompt })).toBeVisible()
  } finally { await respondent.close() }
})
