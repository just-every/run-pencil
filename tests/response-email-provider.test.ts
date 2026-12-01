import { afterEach, expect, it, vi } from 'vitest'
import { productionMailSender } from '../src/core/platform/mail/production.server'

afterEach(() => vi.unstubAllGlobals())

it.each(['sendgrid', 'resend'] as const)('keeps the response email claim private on %s', async provider => {
  const outbound = vi.fn(async (_url: string, _request: RequestInit) => provider === 'sendgrid'
    ? new Response(null, { status: 202 })
    : Response.json({ id: 'test-message-id' }))
  vi.stubGlobal('fetch', outbound)
  const from = 'noreply@example.test'
  const sender = productionMailSender({ kind: provider, from, apiKey: 'fixture-only' })
  const unsubscribeUrl = 'https://forms.example.test/api/public/response-email/unsubscribe/fixture'
  const result = await sender.send({
    from, deliveryId: 'response-email:example', to: ['sales@example.test'], replyTo: 'respondent@example.test',
    subject: 'New lead', text: 'A new form response.',
    headers: { 'Auto-Submitted': 'auto-generated', 'X-Pencil-Response-Email-Claim': 'fixture-claim' },
    unsubscribe: { url: unsubscribeUrl, oneClick: true },
  })

  expect(result.status).toBe('accepted')
  expect(outbound).toHaveBeenCalledTimes(1)
  const payload = JSON.parse(String(outbound.mock.calls[0][1].body))
  expect(payload.reply_to).toEqual(provider === 'sendgrid' ? { email: 'respondent@example.test' } : 'respondent@example.test')
  expect(payload.headers).toEqual({
    'Auto-Submitted': 'auto-generated',
    'List-Unsubscribe': `<${unsubscribeUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  })
})
