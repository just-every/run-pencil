import { generateKeyPairSync, sign } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import type { BuilderDraft, Ledger, WorkspaceSettings } from '../../src/core/app/api'
import type { SurveySettings, SurveyWorkspaceSettings } from '../../src/core/features/embedding/survey-model'
import { nativeHost, signInBrand } from './brand-helpers'
import { contract } from './contract'
import { expect, test } from './fixtures'

type TriggerOptions = { attributes?: Record<string, string | number | boolean>; hidden?: Record<string, string>; identity?: string }
declare global {
  interface Window {
    PencilSurveys: { track(event: string, options?: TriggerOptions): Promise<boolean>; page(options?: TriggerOptions): Promise<boolean> }
  }
}

const trigger = (visitor: Page, event: string, options: TriggerOptions = { attributes: { plan: 'pro', seats: 4 } }) =>
  visitor.evaluate(({ event, options }) => window.PencilSurveys.track(event, options), { event, options })

contract('DIST-015', 'host SDK matches page, event and typed attributes, enforces both cooldowns and discloses only signed identities', async ({ page, browser }) => {
  test.setTimeout(120_000)
  await signInBrand(page)
  const install = process.env.PENCIL_E2E_BASE_URL!
  async function call<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
    const response = await page.request.fetch(path, { method, headers: { Origin: install }, ...(data === undefined ? {} : { data }) })
    expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true)
    return response.json()
  }
  const workspace = await call<WorkspaceSettings>('/api/app/workspace')
  const workspacePath = '/api/app/surveys/settings'
  const original = await call<SurveyWorkspaceSettings & { workspaceId: string }>(workspacePath)
  let settings = { cooldownDays: original.cooldownDays, publicKey: original.publicKey, version: original.version }

  const keyPair = generateKeyPairSync('ed25519')
  const publicKey = keyPair.publicKey.export({ format: 'jwk' }).x!
  const reference = crypto.randomUUID().slice(0, 8)
  const accountPath = '/account-' + reference
  const checkoutEvent = 'checkout.completed.' + reference
  const contact = await call<{ id: string }>('/api/app/distribution/contacts', 'POST', {
    name: 'Browser test contact', email: `survey-${reference}@example.test`, fields: { comment: 'Stored contact value' },
  })

  async function publish(label: string, identityMode: 'identified' | 'anonymous' = 'identified') {
    const { id, slug } = await call<{ id: string; slug: string }>('/api/app/flows', 'POST', {
      title: `Survey ${label}`, slug: `survey-${label}-${reference}`,
    })
    const path = `/api/app/flows/${id}`
    const read = () => call<BuilderDraft>(path + '/draft')
    for (const step of [
      { kind: 'question', questionType: 'short_text', prompt: 'How was your visit?', required: true },
      { kind: 'completion', prompt: 'Thanks for your feedback', questionType: null },
    ]) await call(path + '/draft/steps', 'POST', { expectedVersion: (await read()).flow.draftVersion, step })
    const draft = await read()
    await call(path + '/draft/settings', 'PUT', {
      expectedVersion: draft.flow.draftVersion,
      settings: {
        identityMode,
        reviewBeforeSubmit: true,
        hiddenFields: [
          ...(identityMode === 'identified' ? [{ id: 'email', name: 'email', type: 'email', category: 'identifying' }] : []),
          { id: 'campaign', name: 'utm_campaign', type: 'text', category: 'campaign' },
        ],
        prefill: [{ stepId: draft.steps[0].id, field: 'comment', locked: false }],
      },
    })
    await call(path + '/publish', 'POST', { expectedVersion: (await read()).flow.draftVersion })
    return { id, slug, path, targeting: path + '/targeted-survey' }
  }

  const first = await publish('checkout')
  const second = await publish('page', 'anonymous')
  await page.goto(`/app/flows/${first.id}/builder`)
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await page.getByText('Targeted in-product surveys', { exact: true }).click()
  await page.getByLabel('Enable targeted survey').check()
  await page.getByLabel('Page path', { exact: true }).fill(accountPath)
  await page.getByLabel('Trigger event', { exact: true }).fill(checkoutEvent)
  await page.getByLabel('Matching attributes (JSON)').fill('{"plan":"pro","seats":4}')
  await page.getByLabel('Sample percentage').fill('100')
  await page.getByLabel('Days between displays of this survey').fill('30')
  await page.getByRole('button', { name: 'Save survey targeting' }).click()
  await expect(page.getByText('Survey targeting saved for the published flow.')).toBeVisible()
  await page.getByLabel('Days between any two surveys').fill('14')
  await page.getByLabel('Host signing public key (optional)').fill(publicKey)
  await page.getByRole('button', { name: 'Save workspace survey settings' }).click()
  await expect(page.getByText('Workspace survey settings saved.')).toBeVisible()
  const workspaceConfig = await call<SurveyWorkspaceSettings>(workspacePath)
  settings = { cooldownDays: workspaceConfig.cooldownDays, publicKey: workspaceConfig.publicKey, version: workspaceConfig.version }
  const snippet = await page.getByRole('textbox', { name: 'Survey SDK', exact: true }).inputValue()
  expect(snippet).toContain(`${install}/survey.js?workspace=${workspace.id}`)

  const host = await nativeHost(snippet)
  const contexts: BrowserContext[] = []
  async function open(path = accountPath, existing?: BrowserContext) {
    const context = existing ?? await browser.newContext({ viewport: page.viewportSize(), extraHTTPHeaders: {} })
    if (!existing) contexts.push(context)
    const visitor = await context.newPage()
    await visitor.goto(host.origin + path)
    await expect.poll(() => visitor.evaluate(() => typeof window.PencilSurveys?.track)).toBe('function')
    return visitor
  }
  async function setGlobal(days: number) {
    const updated = await call<SurveyWorkspaceSettings>(workspacePath, 'PUT', { ...settings, cooldownDays: days })
    settings = { cooldownDays: updated.cooldownDays, publicKey: updated.publicKey, version: updated.version }
  }
  async function setSecondSample(percent: number) {
    const previous = await call<SurveySettings>(second.targeting)
    await call(second.targeting, 'PUT', { ...previous, enabled: true, path: accountPath, event: '', samplePercent: percent })
  }
  const frame = (visitor: Page) => visitor.frameLocator('iframe[title="Feedback survey"]')
  async function submit(visitor: Page, answer: string, beforeSubmit?: () => Promise<void>) {
    await frame(visitor).getByRole('textbox', { name: 'How was your visit?' }).fill(answer)
    await frame(visitor).getByRole('button', { name: 'Review answers', exact: true }).click()
    await expect(frame(visitor).getByRole('heading', { name: 'Review your answers' })).toBeVisible()
    await beforeSubmit?.()
    await visitor.waitForTimeout(3200)
    await frame(visitor).getByRole('button', { name: 'Submit response', exact: true }).click()
    await expect(frame(visitor).getByRole('heading', { name: 'Thanks for your feedback' })).toBeVisible()
    await visitor.getByRole('button', { name: 'Close survey' }).click()
    await expect(visitor.getByRole('dialog', { name: 'Pencil survey' })).toHaveCount(0)
  }

  try {
    const sdkUrl = `/survey.js?workspace=${workspace.id}`
    const triggerUrl = `/api/public/surveys/${workspace.id}/trigger`
    expect((await page.request.get(sdkUrl)).status()).toBe(403)
    expect((await page.request.post(triggerUrl, { headers: { Origin: 'https://not-allowed.example.test' }, data: {} })).status()).toBe(403)
    expect((await browser.newContext().then(async context => {
      try { return (await context.request.get(install + first.targeting)).status() } finally { await context.close() }
    }))).toBe(401)

    await call('/api/app/workspace', 'PUT', { ...workspace, embedAllowedOrigins: [host.origin] })
    await setSecondSample(100)

    const visitor = await open('/billing')
    expect(await trigger(visitor, checkoutEvent)).toBe(false)
    await visitor.goto(host.origin + accountPath + '?ignored=yes')
    expect(await trigger(visitor, 'checkout.started')).toBe(false)
    expect(await trigger(visitor, checkoutEvent, { attributes: { plan: 'pro', seats: '4' } })).toBe(false)
    expect(await trigger(visitor, checkoutEvent, { attributes: { plan: 'free', seats: 4 } })).toBe(false)
    await expect(visitor.getByRole('dialog')).toHaveCount(0)

    const subject = `account-${reference}`
    const claims = { audience: install, origin: host.origin, workspaceId: original.workspaceId, subject, expiresAt: Date.now() + 5 * 60_000, contactId: contact.id, hidden: { email: 'signed-member@example.test' } }
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
    function signedClaims(value: typeof claims) {
      const encoded = Buffer.from(JSON.stringify(value)).toString('base64url')
      const signature = sign(null, Buffer.from('pencil-survey-identity.v1.' + encoded), keyPair.privateKey).toString('base64url')
      return encoded + '.' + signature
    }
    const signed = signedClaims(claims)

    expect(await trigger(visitor, checkoutEvent, {
      attributes: { plan: 'pro', seats: 4, subject }, identity: payload,
      hidden: { email: 'forged@example.test', utm_campaign: 'spring', unknown: 'discard this' },
    })).toBe(true)
    await expect(frame(visitor).getByText('Your response is anonymous.', { exact: false })).toBeVisible()
    await expect(frame(visitor).getByRole('textbox', { name: 'How was your visit?' })).toHaveValue('')
    expect(await visitor.evaluate(() => document.querySelector('iframe')?.contentDocument)).toBeNull()
    await submit(visitor, 'Anonymous browser feedback')

    expect(await visitor.evaluate(() => window.PencilSurveys.page())).toBe(false)
    await setGlobal(0)
    await visitor.reload()
    expect(await trigger(visitor, checkoutEvent)).toBe(false)
    await setSecondSample(0)
    expect(await visitor.evaluate(() => window.PencilSurveys.page())).toBe(false)
    await setSecondSample(100)
    expect(await visitor.evaluate(identity => window.PencilSurveys.page({ identity }), signed)).toBe(true)
    await expect(frame(visitor).getByText('Your response is anonymous.', { exact: false })).toBeVisible()
    await expect(frame(visitor).getByRole('textbox', { name: 'How was your visit?' })).toHaveValue('')
    await expect(frame(visitor).getByRole('button', { name: 'Review answers' })).toBeEnabled()
    await visitor.getByRole('button', { name: 'Close survey' }).press('Enter')
    await expect(visitor.getByRole('dialog')).toHaveCount(0)

    const identified = await open()
    expect(await trigger(identified, checkoutEvent, { attributes: { plan: 'pro', seats: 4 }, identity: signed })).toBe(true)
    await expect(frame(identified).getByText(`Your response is identified as ${subject} through your account on the host site.`, { exact: false })).toBeVisible()
    await expect(frame(identified).getByRole('textbox', { name: 'How was your visit?' })).toHaveValue('Stored contact value')
    await expect(frame(identified).getByText('Prefilled · you can edit this answer')).toBeVisible()
    const iframePath = await identified.locator('iframe').getAttribute('src')
    expect(iframePath).not.toContain(subject)
    expect(iframePath).not.toContain(contact.id)
    await submit(identified, 'Edited host prefill', async () => {
      const draft = await call<BuilderDraft>(first.path + '/draft')
      await call(first.path + '/publish', 'POST', { expectedVersion: draft.flow.draftVersion })
    })

    const anotherDevice = await open()
    expect(await trigger(anotherDevice, checkoutEvent, { attributes: { plan: 'pro', seats: 4 }, identity: signed })).toBe(false)

    const outsideWorkspace = await open()
    expect(await trigger(outsideWorkspace, checkoutEvent, {
      attributes: { plan: 'pro', seats: 4 }, identity: signedClaims({ ...claims, workspaceId: 'different-workspace' }),
    })).toBe(true)
    await expect(frame(outsideWorkspace).getByText('Your response is anonymous.', { exact: false })).toBeVisible()
    await expect(frame(outsideWorkspace).getByRole('textbox', { name: 'How was your visit?' })).toHaveValue('')

    await setGlobal(14)
    const race1 = await open()
    const race2 = await open(accountPath, race1.context())
    const results = await Promise.all([trigger(race1, checkoutEvent), race2.evaluate(() => window.PencilSurveys.page())])
    expect(results.filter(Boolean)).toHaveLength(1)

    const ledger = await call<Ledger>(first.path + '/ledger')
    expect(ledger.total).toBe(2)
    const anonymous = ledger.responses.find(row => row.answers[0].value === 'Anonymous browser feedback')
    const verified = ledger.responses.find(row => row.answers[0].value === 'Edited host prefill')
    expect(anonymous).toMatchObject({ source: 'embed', identityMode: 'anonymous', discardedParameters: 2,
      hiddenFields: [{ name: 'utm_campaign', value: 'spring' }] })
    expect(anonymous).not.toHaveProperty('verifiedSubject')
    expect(anonymous).not.toHaveProperty('participant')
    expect(verified).toMatchObject({ source: 'embed', revisionNumber: 1, identityMode: 'identified', verifiedSubject: subject,
      answers: [{ value: 'Edited host prefill', prefill: 'edited' }], hiddenFields: [{ name: 'email', value: 'signed-member@example.test' }] })
    expect(JSON.stringify(ledger)).not.toMatch(/forged@example\.test|discard this|Stored contact value/)
  } finally {
    await Promise.all(contexts.map(context => context.close()))
    await host.close()
    await call('/api/app/workspace', 'PUT', workspace)
    await call(workspacePath, 'PUT', { cooldownDays: original.cooldownDays, publicKey: original.publicKey, version: settings.version })
  }
})
