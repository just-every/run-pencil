import { applyD1Migrations, env, SELF, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import type { BuilderDraft } from '../../src/core/app/api'
import { createWorkerApp } from '../../src/core/app/worker'
import { createPencilServices } from '../../src/core/app/services'
import { materializeResponseEmails } from '../../src/core/features/notifications/response-email-data'
import { issueLoadTime } from '../../src/core/features/traffic/loadTime'
import { createPencilPlatform } from '../../src/core/platform/runtime'
import { contract } from '../../src/test/contract'
import { testDevKey } from '../helpers/dev-key.mjs'
import { googleHttp } from './google-import-http'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

contract(['NOTIFY-006', 'LOGIC-001', 'FIELD-015'], 'confirms each rule recipient before escaped response mail, deduplicates replay, and stops on one-click unsubscribe', async () => {
  const f = await googleHttp()
  const slug = 'response-email-proof'
  const created = await f.call('/api/app/flows', { title: 'Sales inquiries', slug })
  expect(created.status).toBe(201)
  const { id } = await created.json() as { id: string }
  const base = `/api/app/flows/${id}`
  const publicBase = `/api/public/flows/${slug}`
  const draft = async () => (await (await f.call(`${base}/draft`)).json()) as BuilderDraft
  for (const step of [
    { kind: 'question', questionType: 'single_choice', prompt: 'Plan', required: true, choices: [{ value: 'enterprise', label: 'Enterprise' }, { value: 'basic', label: 'Basic' }] },
    { kind: 'question', questionType: 'email', prompt: 'Work email', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'Request', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'Private note', required: true },
    { kind: 'question', questionType: 'short_text', prompt: 'Optional note' },
    { kind: 'question', questionType: 'date', prompt: 'Visit date', required: true, questionSettings: { displayFormat: 'DD/MM/YYYY' } },
    { kind: 'question', questionType: 'number', prompt: 'Company size', required: true },
    { kind: 'completion', questionType: null, prompt: 'Received' },
  ]) {
    const reply = await f.call(`${base}/draft/steps`, { expectedVersion: (await draft()).flow.draftVersion, step })
    expect(reply.status, await reply.clone().text()).toBe(201)
  }
  const authored = await draft()
  const [plan, email, feedback, privateNote, optional, date, size] = authored.steps
  const enterprise = authored.choices.find(choice => choice.value === 'enterprise')!.id
  const basic = authored.choices.find(choice => choice.value === 'basic')!.id
  const sales = 'sales-receive@example.test', leads = 'leads-receive@example.test', delayed = 'delayed-receive@example.test'
  const declined = 'declined-receive@example.test', archived = 'archived-receive@example.test'
  const masked = 'masked-receive@example.test', restarted = 'restored-rule@example.test'
  const settings: NonNullable<BuilderDraft['formSettings']> = {
    ...authored.formSettings!,
    hiddenFields: [{ id: 'campaign', name: 'campaign', type: 'text', category: 'plain' }],
    calculations: [{ id: 'double', name: 'Double', type: 'number', expression: { kind: 'multiply', left: { kind: 'answer', stepId: size.id }, right: { kind: 'literal', value: 2 } } }],
    responseEmails: [
      { id: 'sales', name: 'Enterprise sales', recipients: [sales], replyToStepId: email.id, withheldStepIds: [privateNote.id],
        subject: `Lead {{${feedback.id}}} on {{${date.id}}}`,
        body: `Request {{${feedback.id}}}\nPrivate {{${privateNote.id}}}\nOptional [{{${optional.id}}}]\nCampaign {{hidden:campaign}}\nDouble {{variable:double}}`,
        condition: { kind: 'test', stepId: plan.id, operator: 'equals', value: enterprise } },
      { id: 'leads', name: 'Qualified leads', recipients: [leads], subject: 'Qualified lead', body: 'A qualified lead arrived.',
        condition: { kind: 'group', join: 'or', conditions: [
          { kind: 'test', stepId: size.id, operator: 'greater_than_or_equal', value: 50 },
          { kind: 'test', stepId: email.id, operator: 'ends_with', value: '@example.com' },
        ] } },
      { id: 'delayed', name: 'Delayed confirmation', recipients: [delayed], subject: 'Later response', body: 'An answer arrived.',
        condition: { kind: 'test', stepId: size.id, operator: 'equals', value: 13 } },
      { id: 'declined', name: 'Declined confirmation', recipients: [declined], subject: 'Declined response', body: 'An answer arrived.',
        condition: { kind: 'test', stepId: size.id, operator: 'equals', value: 23 } },
      { id: 'archived', name: 'Archived rule', recipients: [archived], subject: 'Archived response', body: 'An answer arrived.',
        condition: { kind: 'test', stepId: size.id, operator: 'equals', value: 33 } },
      { id: 'masked', name: 'Later withholding', recipients: [masked], replyToStepId: email.id,
        subject: `Lead {{${feedback.id}}}`, body: `Contact {{${email.id}}}`,
        condition: { kind: 'test', stepId: size.id, operator: 'equals', value: 43 } },
      { id: 'restart', name: 'Restored rule', recipients: [restarted], subject: 'Restored rule response', body: 'An answer arrived.',
        condition: { kind: 'test', stepId: size.id, operator: 'equals', value: 53 } },
    ],
  }
  const save = (value: typeof settings, expectedVersion: number) => f.call(`${base}/draft/settings`, { settings: value, expectedVersion }, { method: 'PUT' })
  const publish = async () => expect((await f.call(`${base}/publish`, { expectedVersion: (await draft()).flow.draftVersion })).status).toBe(201)
  const oversizedMailbox = `${'x'.repeat(65)}@example.test`
  expect((await save({ ...settings, responseEmails: [{ ...settings.responseEmails![0], recipients: ['a@example.test\r\nBcc: b@example.test'] }] }, authored.flow.draftVersion)).status).toBe(400)
  expect((await save({ ...settings, responseEmails: [{ ...settings.responseEmails![0], recipients: [oversizedMailbox] }] }, authored.flow.draftVersion)).status).toBe(400)
  expect((await save(settings, authored.flow.draftVersion)).status).toBe(200)
  await publish()
  const publicFlow = await f.call(publicBase, undefined, { auth: false })
  expect(await publicFlow.text()).not.toContain(sales)
  const otherCompany = await googleHttp()
  expect((await otherCompany.call(`${base}/response-emails`)).status).toBe(404)
  expect((await f.call(`${base}/response-emails`, undefined, { auth: false })).status).toBe(401)

  const respond = (body: unknown) => f.call(`${publicBase}/responses`, body, { auth: false })
  const submission = async (choice: string, address: string, companySize: number, held = false) => {
    const started = await f.call(`${publicBase}/sessions`, { deviceClass: 'desktop', source: 'direct' }, { auth: false })
    expect(started.status).toBe(201)
    const { sessionId, sessionToken, revisionId } = await started.json() as { sessionId: string; sessionToken: string; revisionId: string }
    return { sessionId, sessionToken, idempotencyKey: crypto.randomUUID(), hidden: { campaign: '<promo>' },
      loadTime: await issueLoadTime(env.SESSION_SECRET, revisionId, Date.now() - (held ? 0 : 5000)), answers: [
        { stepId: plan.id, value: choice }, { stepId: email.id, value: address }, { stepId: feedback.id, value: '<b>bold</b> {{hidden:campaign}}' },
        { stepId: privateNote.id, value: 'PRIVATE-NEVER-MAILED' }, { stepId: date.id, value: '2026-07-04' }, { stepId: size.id, value: companySize },
      ] }
  }
  const submit = async (...input: Parameters<typeof submission>) => {
    const body = await submission(...input)
    const result = await respond(body)
    expect(result.status, await result.clone().text()).toBe(201)
    return { body, ...await result.json() as { responseId: string } }
  }
  const origin = 'https://localhost'
  const platform = createPencilPlatform('http://localhost', { ...env, APP_ORIGIN: origin })
  const consentApp = createWorkerApp(undefined, platform)
  const dispatcher = createPencilServices(platform).notifications.responseEmails
  type Mail = { id: string; to: string[]; subject: string; text: string; html: string; replyTo?: string; headers: Record<string, string> }
  const messages = async (address: string) => {
    const receipt = await SELF.fetch('http://localhost/__test/mail', { headers: { 'x-rer-dev-key': testDevKey } })
    expect(receipt.status).toBe(200)
    return ((await receipt.json() as { messages: Mail[] }).messages).filter(message => message.to.includes(address))
  }
  const confirm = async (mail: Mail) => {
    expect(mail.subject).toBe('Confirm response emails')
    expect(mail.text).not.toMatch(/PRIVATE-NEVER-MAILED|<b>bold<\/b>|<promo>/)
    const url = mail.text.match(/https:\/\/[^\s]+/)![0]
    expect((await consentApp.request(url)).status).toBe(200)
    return () => consentApp.request(url, { method: 'POST', body: new URLSearchParams({ 'response-email': 'confirm' }) })
  }
  const optOutOf = (mail: Mail) => {
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    return consentApp.request(mail.headers['List-Unsubscribe'].slice(1, -1), {
      method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
    })
  }

  const invalid = await respond(await submission(enterprise, 'person@example.com\r\nBcc: other@example.test', 3))
  expect(invalid.status).toBe(400)
  await submit(basic, 'person@different.test', 3)
  const held = await submit(enterprise, 'person@different.test', 3, true)
  expect(await env.DB.prepare('SELECT state FROM responses WHERE id=?').bind(held.responseId).first()).toEqual({ state: 'quarantined' })
  await dispatcher.run()
  expect(await messages(sales)).toEqual([])
  expect(await messages(leads)).toEqual([])

  const first = await submit(enterprise, 'Respondent@different.test', 3)
  await Promise.all([dispatcher.run(), dispatcher.run()])
  const pending = await messages(sales)
  expect(pending).toHaveLength(1)
  const consent = await confirm(pending[0])
  const confirmationUrl = pending[0].text.match(/https:\/\/[^\s]+/)![0]
  expect((await consentApp.request(confirmationUrl.replace('/confirm/', '/unsubscribe/'), {
    method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
  })).status).toBe(404)
  await dispatcher.run()
  expect(await messages(sales)).toHaveLength(1)
  expect((await consent()).status).toBe(200)
  expect((await respond(first.body)).status).toBe(201)
  expect((await consent()).status).toBe(200)
  await Promise.all([dispatcher.run(), dispatcher.run()])
  const [mail, ...earlier] = await messages(sales)
  expect(earlier).toHaveLength(1)
  expect(mail).toMatchObject({ replyTo: 'Respondent@different.test', subject: 'Lead <b>bold</b> {{hidden:campaign}} on 04/07/2026',
    headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'Auto-Submitted': 'auto-generated' } })
  expect(mail.text).toContain('Request <b>bold</b> {{hidden:campaign}}')
  expect(mail.text).toContain('Optional []\nCampaign <promo>\nDouble 6')
  expect(mail.html).toContain('&lt;b&gt;bold&lt;/b&gt; {{hidden:campaign}}')
  expect(mail.html).not.toContain('<b>bold</b>')
  expect(mail.html).toContain('withheld, sign in to view')
  expect(JSON.stringify(mail)).not.toContain('PRIVATE-NEVER-MAILED')
  expect(mail.text).toContain(`/app/flows/${id}/results`)
  const unsubscribe = mail.headers['List-Unsubscribe'].slice(1, -1)
  expect(unsubscribe).toMatch(/^https:\/\/localhost\/api\/public\/response-email\/unsubscribe\//)
  expect((await consentApp.request(unsubscribe)).status).toBe(200)
  await submit(enterprise, oversizedMailbox, 3)
  await dispatcher.run()
  const afterUnsupportedReply = await messages(sales)
  expect(afterUnsupportedReply).toHaveLength(3)
  expect(afterUnsupportedReply[0].replyTo).toBeUndefined()
  const optOut = () => consentApp.request(unsubscribe, { method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }) })
  expect((await optOut()).status).toBe(204)
  expect((await optOut()).status).toBe(204)
  expect((await consent()).status).toBe(404)
  await submit(enterprise, 'person@different.test', 3)
  await dispatcher.run()
  expect(await messages(sales)).toHaveLength(3)
  const status = await (await f.call(`${base}/response-emails`)).json()
  expect(status).toMatchObject({ recipients: [{ email: sales, consent: 'Unsubscribed' }] })

  const heldLead = await submit(basic, 'held@different.test', 50, true)
  await submit(basic, 'small@different.test', 50)
  await submit(basic, 'small@EXAMPLE.COM', 3)
  await dispatcher.run()
  const matching = await messages(leads)
  expect(matching).toHaveLength(1)
  expect((await (await confirm(matching[0]))()).status).toBe(200)
  await dispatcher.run()
  expect((await messages(leads)).map(message => message.subject)).toEqual(['Qualified lead', 'Qualified lead', 'Confirm response emails'])
  expect((await f.call(`/api/app/responses/${heldLead.responseId}/release`, {})).status).toBe(204)
  await dispatcher.run()
  expect((await messages(leads)).map(message => message.subject)).toEqual(['Qualified lead', 'Qualified lead', 'Qualified lead', 'Confirm response emails'])
  expect(await messages(sales)).toHaveLength(3)
  expect((await f.call(`/api/app/responses/${first.responseId}`, {}, { method: 'DELETE' })).status).toBe(204)
  expect((await messages(sales)).map(message => message.id)).not.toContain(mail.id)

  await submit(basic, 'later@different.test', 13)
  await dispatcher.run()
  const [invitation] = await messages(delayed)
  const lateConsent = await confirm(invitation)
  await dispatcher.run(new Date(Date.now() + 8 * 86_400_000).toISOString())
  const afterExpiry = await (await f.call(`${base}/response-emails`)).json()
  expect(afterExpiry).toMatchObject({ recipients: expect.arrayContaining([{ ruleId: 'delayed', email: delayed, consent: 'Awaiting confirmation', expired: 1, unsuccessful: 0 }]) })
  expect((await lateConsent()).status).toBe(200)
  await dispatcher.run()
  expect(await messages(delayed)).toHaveLength(1)

  await submit(basic, 'decline@different.test', 23)
  await dispatcher.run()
  const [declineInvitation] = await messages(declined)
  const declineConsent = await confirm(declineInvitation)
  expect((await optOutOf(declineInvitation)).status).toBe(204)
  expect((await declineConsent()).status).toBe(404)
  await submit(basic, 'decline-again@different.test', 23)
  await dispatcher.run()
  expect(await messages(declined)).toHaveLength(1)

  await submit(basic, 'hidden-contact@different.test', 43)
  await dispatcher.run()
  const [maskedInvitation] = await messages(masked)
  const maskedConsent = await confirm(maskedInvitation)
  const saferRules = settings.responseEmails!.map(rule => rule.id === 'masked'
    ? { ...rule, withheldStepIds: [feedback.id, email.id], replyToStepId: undefined } : rule)
  await submit(basic, 'paused@different.test', 53)
  await materializeResponseEmails(env.DB, new Date().toISOString())
  expect((await messages(restarted))).toHaveLength(0)
  expect((await save({ ...settings, responseEmails: saferRules.filter(rule => rule.id !== 'restart') }, (await draft()).flow.draftVersion)).status).toBe(200)
  await publish()
  await dispatcher.run()
  expect((await maskedConsent()).status).toBe(200)
  await dispatcher.run()
  const [maskedMail] = await messages(masked)
  expect(maskedMail.subject).toBe('Lead withheld, sign in to view')
  expect(maskedMail.html).toContain('Contact withheld, sign in to view')
  expect(maskedMail.replyTo).toBeUndefined()
  expect(JSON.stringify(maskedMail)).not.toContain('hidden-contact@different.test')

  expect((await save({ ...settings, responseEmails: saferRules }, (await draft()).flow.draftVersion)).status).toBe(200)
  await publish()
  await submit(basic, 'resumed@different.test', 53)
  await dispatcher.run()
  const resumed = await messages(restarted)
  expect(resumed).toHaveLength(1)
  expect((await (await confirm(resumed[0]))()).status).toBe(200)
  await dispatcher.run()
  expect((await messages(restarted)).map(message => message.subject)).toEqual(['Restored rule response', 'Confirm response emails'])

  await submit(basic, 'archive@different.test', 33)
  await dispatcher.run()
  const [archiveInvitation] = await messages(archived)
  const archiveConsent = await confirm(archiveInvitation)
  expect((await f.call(`${base}/archive`, {})).ok).toBe(true)
  expect((await archiveConsent()).status).toBe(404)
  await dispatcher.run()
  expect(await messages(archived)).toHaveLength(1)
  expect(await env.DB.prepare(`SELECT d.status FROM response_email_deliveries d JOIN response_email_subscriptions s ON s.id=d.subscription_id
    WHERE s.email=? AND d.response_id IS NOT NULL`).bind(archived).first()).toEqual({ status: 'cancelled' })
})
