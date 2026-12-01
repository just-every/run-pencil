import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import type { RequestServices } from '../../app/request-context'
import { resourceId, validateInput } from '../../shared/validation'
import { changeResponseEmailConsent, responseEmailConsentPath } from './response-email-consent'

const params = z.object({ action: z.enum(['confirm', 'unsubscribe']), token: z.string().regex(/^[a-f\d-]{36}\.[a-f\d]{64}$/) })
function consentPage(title: string, content: string, status = 200) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><main><h1>${title}</h1>${content}</main></html>`, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
  })
}

export function registerResponseEmailRoutes(app: Hono<WorkerEnvironment>, services: RequestServices) {
  app.get('/api/app/flows/:flowId/response-emails', validateInput('param', z.object({ flowId: resourceId })), async c =>
    c.json(await services(c).notifications.responseEmails.read(c.get('operatorSession').workspaceId, c.req.valid('param').flowId)))
  const path = `${responseEmailConsentPath}/:action/:token`
  app.get(path, validateInput('param', params), c => {
    const action = c.req.valid('param').action
    const title = action === 'confirm' ? 'Confirm response emails' : 'Unsubscribe from response emails'
    return consentPage(title, `<form method="post"><button name="response-email" value="${action}">${title}</button></form>`)
  })
  app.post(path, bodyLimit({ maxSize: 4096 }), validateInput('param', params), async c => {
    const { action, token } = c.req.valid('param')
    let form
    try { form = await c.req.raw.formData() } catch { return c.text('Use the button on the email preference page.', 400) }
    const oneClick = action === 'unsubscribe' && form.get('List-Unsubscribe') === 'One-Click'
    if (!oneClick && form.get('response-email') !== action) return c.text('Use the button on the email preference page.', 400)
    const platform = c.get('platform')
    const changed = await changeResponseEmailConsent(platform.databaseBinding, platform.configuration.sessionSecret, action, token)
    if (!changed) return consentPage('Email link unavailable', '<p>This link is invalid or no longer active.</p>', 404)
    if (oneClick) return c.body(null, 204)
    return action === 'confirm'
      ? consentPage('Response emails confirmed', '<p>You will receive matching responses for this rule.</p>')
      : consentPage('Unsubscribed', '<p>This rule will no longer send response emails to your address.</p>')
  })
}
