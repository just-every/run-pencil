import { developmentInbox } from '../helpers/development-outbox'
import { devKeyHeaders } from '../helpers/dev-key.mjs'
import { operatorEmail } from './auth-identity'
import { contract } from './contract'
import { expect } from './fixtures'

contract(['NOTIFY-006'], 'authors and publishes a conditional response email from the completion screen', async ({ page }, info) => {
  const request = page.request
  const headers = { Origin: new URL(info.project.use.baseURL!).origin }
  const email = operatorEmail()
  expect((await request.post('/auth/magic-link', { headers, data: { email } })).ok()).toBe(true)
  const inbox = await developmentInbox(path => request.get(path, { headers: devKeyHeaders }), email)
  expect((await request.post('/auth/confirm', { headers, data: { token: inbox.messages[0].magicLinkToken }, maxRedirects: 0 })).status()).toBe(303)

  const created = await request.post('/api/app/flows', { headers, data: { title: 'Sales routing', slug: `response-email-${info.project.name}-${Date.now()}` } })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  const path = `/api/app/flows/${id}`
  const draft = async () => (await request.get(`${path}/draft`)).json()
  for (const step of [
    { kind: 'question', questionType: 'number', prompt: 'Company size', required: true },
    { kind: 'question', questionType: 'email', prompt: 'Work email', required: true },
    { kind: 'completion', questionType: null, prompt: 'Received' },
  ]) {
    expect((await request.post(`${path}/draft/steps`, { headers, data: { expectedVersion: (await draft()).flow.draftVersion, step } })).status()).toBe(201)
  }
  const [size, workEmail] = (await draft()).steps
  await page.goto(`/app/flows/${id}/builder`)
  await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
  await page.getByRole('button', { name: /Received/ }).click()
  await page.getByText('Conditional response emails', { exact: true }).click()
  await page.getByRole('button', { name: 'Add response email rule' }).click()
  const panel = page.locator('.response-email-settings')
  await panel.getByLabel('Rule name').fill('Sales team')
  await panel.getByLabel('Recipients (comma-separated)').fill('sales@example.test')
  await panel.getByLabel('Reply-To').selectOption(workEmail.id)
  await panel.getByLabel('Recall value').selectOption(size.id)
  await panel.getByRole('button', { name: 'Insert into message' }).click()
  await panel.getByRole('checkbox', { name: 'Send only when conditions match' }).check()
  await panel.getByLabel('Condition', { exact: true }).selectOption('greater_than_or_equal')
  await panel.getByLabel('Value', { exact: true }).fill('50')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const publish = page.getByRole('button', { name: 'Publish', exact: true })
  await expect(publish).toBeDisabled()
  await panel.getByRole('button', { name: 'Save response email rules' }).click()
  await expect(page.getByText('Response email rules saved to the draft. Publish to apply them.')).toBeVisible()
  expect((await draft()).formSettings.responseEmails).toMatchObject([{
    name: 'Sales team', recipients: ['sales@example.test'], replyToStepId: workEmail.id,
    body: expect.stringContaining(`{{${size.id}}}`), condition: { stepId: size.id, operator: 'greater_than_or_equal', value: 50 },
  }])
  const published = page.waitForResponse(response => response.url().endsWith(`${path}/publish`) && response.request().method() === 'POST')
  await publish.click()
  expect((await published).status()).toBe(201)
})
