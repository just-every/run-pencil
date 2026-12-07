import { expect } from './fixtures'
import { contract } from './contract'
import { signInEmptyWorkspace } from './authoring-helpers'
import { openFilters } from './filter-helpers'
import type { BuilderDraft } from '../../src/core/app/api'

contract('PROG-004', 'an operator sets a score rule, reviews anonymous feedback and reads its on-time rate', async ({ page }) => {
  await signInEmptyWorkspace(page)
  async function call<T>(path: string, data?: unknown): Promise<T> {
    const reply = await page.request.fetch(path, { method: data === undefined ? 'GET' : 'POST', data })
    expect(reply.ok(), path).toBe(true)
    return reply.status() === 204 ? undefined as T : reply.json()
  }
  const slug = 'score-follow-up-' + Date.now()
  const flow = await call<{id:string}>('/api/app/flows', { slug, title: 'Visit satisfaction' })
  const root = '/api/app/flows/' + flow.id
  for (const step of [
    { kind: 'question', questionType: 'csat', prompt: 'How satisfied were you?', required: true },
    { kind: 'completion', questionType: null, prompt: 'Thank you' },
  ]) {
    const draft = await call<BuilderDraft>(root + '/draft')
    await call(root + '/draft/steps', { step, expectedVersion: draft.flow.draftVersion })
  }
  const draft = await call<BuilderDraft>(root + '/draft')
  await call(root + '/publish', { expectedVersion: draft.flow.draftVersion })
  await page.goto('/app/flows/' + flow.id + '/inbox')
  await page.getByText('Low-score follow-up rule · Off', { exact: true }).click()
  await page.getByLabel('Score type').selectOption('csat')
  await page.getByLabel('Score at or below').fill('2')
  await page.getByLabel('Due within (hours)').fill('12')
  await page.getByRole('button', { name: 'Save rule' }).click()
  await expect(page.getByText('Low-score follow-up rule · On', { exact: true })).toBeVisible()

  const path = '/api/public/flows/' + slug
  const session = await call<{sessionId:string;sessionToken:string;loadTime:string}>(path + '/sessions', { source: 'direct', deviceClass: 'mobile' })
  const receipt = await call<{responseId:string;disposition:string}>(path + '/responses', {
    ...session, idempotencyKey: 'score-' + session.sessionId, answers: [{ stepId: draft.steps[0].id, value: 2 }],
  })
  if (receipt.disposition === 'quarantined') await call('/api/app/responses/' + receipt.responseId + '/release', {})
  const inbox = page.getByRole('region', { name: 'Submission inbox' })
  await openFilters(inbox)
  await inbox.getByRole('combobox', { name: 'Score follow-up', exact: true }).selectOption('open')
  await inbox.getByRole('button', { name: /^Open / }).click()
  const followUp = page.getByRole('region', { name: 'Score follow-up', exact: true })
  await expect(followUp.getByRole('heading', { name: 'CSAT follow-up · score 2' })).toBeVisible()
  await expect(followUp).toContainText('Anonymous response. No contact route.')
  await expect(followUp.getByRole('checkbox')).toHaveCount(0)
  await followUp.getByLabel('Follow-up outcome').fill('Changed the appointment instructions.')
  await followUp.getByRole('button', { name: 'Record outcome and close' }).click()
  await expect(inbox.getByText('No released submissions match these filters.')).toBeVisible()
  await inbox.getByRole('combobox', { name: 'Score follow-up', exact: true }).selectOption('closed')
  await inbox.getByRole('button', { name: /^Open / }).click()
  await expect(followUp).toContainText('Changed the appointment instructions.')
  await inbox.getByRole('link', { name: /Back to form results/ }).click()
  const rate = page.locator('.metric-card').filter({ hasText: 'On-time follow-up' })
  await expect(rate).toContainText('0%')
  await expect(rate).toContainText('0 contacted by the deadline / 1 qualifying response')
})
