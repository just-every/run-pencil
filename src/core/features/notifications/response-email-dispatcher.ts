import type { MailMessage, MailSender } from '../../../base/operator-auth/index.mjs'
import type { MailConfiguration } from '../../platform/mail'
import { NotFoundError } from '../../shared/errors'
import { formSettings } from '../../shared/hiddenFields'
import { retryInstant } from '../distribution'
import { readNotificationBrand } from './brand'
import { composeResponseNotification, escapeNotificationHtml, notificationSenderError } from './compose'
import { responseEmailConsentUrl, type ConsentSubscription } from './response-email-consent'
import { materializeResponseEmails, responseEmailEligible, subscriptionCurrent } from './response-email-data'
import { renderResponseEmail } from './response-email-compose'

const unchangedResponse = `r.id=d.response_id AND r.flow_id=s.flow_id AND r.updated_at=d.response_updated_at AND ${responseEmailEligible}`
const activeSubscription = `EXISTS(SELECT 1 FROM response_email_subscriptions s WHERE s.id=d.subscription_id AND s.nonce IS NOT NULL)`
export const responseEmailDeliveryLive = `s.nonce IS NOT NULL AND s.unsubscribed_at IS NULL AND ${subscriptionCurrent} AND (
  (d.response_id IS NULL AND s.confirmed_at IS NULL AND EXISTS (
    SELECT 1 FROM response_email_deliveries waiting WHERE waiting.subscription_id=s.id AND waiting.response_id IS NOT NULL AND waiting.status='pending'
  )) OR (d.response_id IS NOT NULL AND s.confirmed_at<=d.expires_at AND EXISTS (SELECT 1 FROM responses r WHERE ${unchangedResponse}))
)`
type Due = ConsentSubscription & { id: string; flowId: string; workspaceId: string; ruleId: string; email: string; attempts: number; firstAttempt: string | null;
  responseId: string | null; revisionId: string; settingsJson: string; contextJson: string; policyJson: string | null; flowTitle: string; submittedAt: string; timeZone: string;
  currentRevisionId: string; currentWithheldJson: string | null }

export class ResponseEmailDispatcher {
  constructor(private db: D1Database, private sender: MailSender, private options: {
    origin: string; secret: string; from: string; provider: MailConfiguration['kind']; configurationFailure: string | null
  }) {}

  async read(workspaceId: string, flowId: string) {
    if (!await this.db.prepare('SELECT 1 FROM flows WHERE id=? AND workspace_id=?').bind(flowId, workspaceId).first()) throw new NotFoundError('This flow does not exist.')
    const { results } = await this.db.prepare(`SELECT s.rule_id AS ruleId,s.email,
      CASE WHEN s.unsubscribed_at IS NOT NULL THEN 'Unsubscribed' WHEN s.confirmed_at IS NOT NULL AND s.nonce IS NOT NULL THEN 'Confirmed'
        WHEN s.nonce IS NULL OR c.id IS NULL THEN 'Confirmation required' WHEN c.status IN ('failed','unknown') THEN 'Confirmation not delivered' ELSE 'Awaiting confirmation' END AS consent,
      (SELECT count(*) FROM response_email_deliveries d WHERE d.subscription_id=s.id AND d.status='expired') AS expired,
      (SELECT count(*) FROM response_email_deliveries d WHERE d.subscription_id=s.id AND d.response_id IS NOT NULL AND d.status IN ('failed','unknown')) AS unsuccessful
      FROM response_email_subscriptions s LEFT JOIN response_email_deliveries c ON c.subscription_id=s.id AND c.response_id IS NULL
      WHERE s.flow_id=? AND ${subscriptionCurrent} AND (s.nonce IS NOT NULL OR s.unsubscribed_at IS NOT NULL)
      ORDER BY s.rule_id,s.email`).bind(flowId).all<{ruleId: string; email: string; consent: string; expired: number; unsuccessful: number}>()
    return { recipients: results, supportsReplyTo: ['sendgrid', 'resend', 'local-development'].includes(this.options.provider),
      failure: this.options.provider === 'none' ? 'Email delivery is off in this installation.' : this.options.configurationFailure ?? notificationSenderError(this.options.from, this.options.provider) }
  }

  async run(now = new Date().toISOString()) {
    // Most installations start with no configured rules. Avoid waking a write
    // batch on each request until a published revision can create deliveries.
    const configured = await this.db.prepare(`SELECT 1 FROM flow_revisions
      WHERE state='published' AND json_array_length(form_settings_json,'$.responseEmails')>0 LIMIT 1`).first()
    if (!configured) return
    await materializeResponseEmails(this.db, now)
    await this.retireDeliveries(now)
    const { results } = await this.db.prepare(`SELECT d.id,d.attempts,d.first_attempt_at AS firstAttempt,s.id AS subscriptionId,s.nonce,s.rule_id AS ruleId,s.email,
        f.id AS flowId,w.id AS workspaceId,w.time_zone AS timeZone,d.response_id AS responseId,r.revision_id AS revisionId,
        r.response_context_json AS contextJson,v.form_settings_json AS settingsJson,v.policy_snapshot_json AS policyJson,v.title AS flowTitle,r.completed_at AS submittedAt,
        cv.id AS currentRevisionId,(SELECT json_extract(rule.value,'$.withheldStepIds') FROM json_each(cv.form_settings_json,'$.responseEmails') rule
          WHERE json_extract(rule.value,'$.id')=s.rule_id) AS currentWithheldJson
      FROM response_email_deliveries d JOIN response_email_subscriptions s ON s.id=d.subscription_id JOIN flows f ON f.id=s.flow_id
        JOIN workspaces w ON w.id=f.workspace_id LEFT JOIN responses r ON r.id=d.response_id LEFT JOIN flow_revisions v ON v.id=r.revision_id
        JOIN flow_revisions cv ON cv.flow_id=f.id AND cv.is_current=1 AND cv.state='published'
      WHERE d.status='pending' AND d.available_at<=? AND ${responseEmailDeliveryLive} ORDER BY d.available_at,d.id LIMIT 50`).bind(now).all<Due>()
    for (const row of results) {
      const claim = crypto.randomUUID()
      const started = await this.db.batch([
        this.db.prepare(`INSERT OR IGNORE INTO response_email_attempts(id,delivery_id,ordinal,event,created_at)
          SELECT ?,d.id,d.attempts+1,'started',? FROM response_email_deliveries d JOIN response_email_subscriptions s ON s.id=d.subscription_id
          WHERE d.id=? AND d.status='pending' AND d.attempts=? AND d.available_at<=? AND ${responseEmailDeliveryLive}`).bind(claim, now, row.id, row.attempts, now),
        this.db.prepare(`UPDATE response_email_deliveries SET status='sending',attempts=attempts+1,
          first_attempt_at=COALESCE(first_attempt_at,?),last_attempt_at=?
          WHERE id=? AND status='pending' AND EXISTS(SELECT 1 FROM response_email_attempts a WHERE a.id=? AND a.ordinal=response_email_deliveries.attempts+1)`)
          .bind(now, now, row.id, claim),
      ])
      if (started[1].meta.changes) await this.deliver({ ...row, attempts: row.attempts + 1, firstAttempt: row.firstAttempt ?? now }, claim, now)
    }
  }

  private async retireDeliveries(now: string) {
    const interrupted = new Date(Date.parse(now) - 300_000).toISOString()
    const retryDeadline = new Date(Date.parse(now) - 3_600_000).toISOString()
    await this.db.batch([
      this.db.prepare(`INSERT OR IGNORE INTO response_email_attempts(id,delivery_id,ordinal,event,created_at)
        SELECT 'interrupted:'||id||':'||attempts,id,attempts,'unknown',? FROM response_email_deliveries d
        WHERE status='sending' AND last_attempt_at<=? AND ${activeSubscription}`).bind(now, interrupted),
      this.db.prepare(`UPDATE response_email_deliveries AS d SET status='unknown'
        WHERE status='sending' AND last_attempt_at<=? AND ${activeSubscription}`).bind(interrupted),
      this.db.prepare(`UPDATE response_email_deliveries AS d SET status='expired' WHERE status='pending' AND expires_at<=? AND EXISTS (
        SELECT 1 FROM response_email_subscriptions s WHERE s.id=d.subscription_id AND s.nonce IS NOT NULL AND (s.confirmed_at IS NULL OR s.confirmed_at>d.expires_at))`).bind(now),
      this.db.prepare(`UPDATE response_email_deliveries AS d SET status='cancelled' WHERE status='pending' AND EXISTS (
        SELECT 1 FROM response_email_subscriptions s WHERE s.id=d.subscription_id AND s.nonce IS NOT NULL
          AND (s.unsubscribed_at IS NOT NULL OR NOT ${subscriptionCurrent} OR (d.response_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM responses r WHERE ${unchangedResponse}))))`),
      this.db.prepare(`UPDATE response_email_deliveries AS d SET status='failed'
        WHERE status='pending' AND first_attempt_at<? AND ${activeSubscription}`).bind(retryDeadline),
    ])
  }

  private async message(row: Due, claim: string): Promise<MailMessage & { replyTo?: string; unsubscribe?: { url: string; oneClick: true } }> {
    const { origin, secret, from, provider } = this.options
    const headers = { 'Auto-Submitted': 'auto-generated', 'X-Pencil-Response-Email-Claim': claim }
    const envelope = { deliveryId: row.id, from, to: [row.email] }
    const brand = await readNotificationBrand(this.db, row.workspaceId)
    const unsubscribeUrl = await responseEmailConsentUrl(origin, secret, row, 'unsubscribe')
    const unsubscribe = new URL(unsubscribeUrl).protocol === 'https:' ? { unsubscribe: { url: unsubscribeUrl, oneClick: true as const } } : {}
    if (!row.responseId) {
      const link = await responseEmailConsentUrl(origin, secret, row, 'confirm')
      const subject = 'Confirm response emails'
      const notice = `${brand.businessName} added this address to a form response email rule.`
      const text = `${notice} Confirm to receive matching responses.\n\n${link}\n\nUnsubscribe from this rule: ${unsubscribeUrl}`
      const html = `<p>${escapeNotificationHtml(notice)}</p><p><a href="${escapeNotificationHtml(link)}">Confirm response emails</a></p><p><a href="${escapeNotificationHtml(unsubscribeUrl)}">Unsubscribe from this rule</a></p>`
      return { ...envelope, subject, text, html, headers, ...unsubscribe }
    }
    const rule = formSettings(row.settingsJson).responseEmails?.find(rule => rule.id === row.ruleId)
    if (!rule) throw new Error('Response email rule is missing from its published revision.')
    const currentWithheld = JSON.parse(row.currentWithheldJson ?? '[]') as string[]
    const withheldStepIds = [...(rule.withheldStepIds ?? []), ...currentWithheld]
    const details = await renderResponseEmail(this.db, { ...row, responseId: row.responseId }, { ...rule, withheldStepIds })
    const replyTo = provider === 'rer' ? undefined : details.replyTo
    const message = composeResponseNotification({ ...brand, ...(provider === 'rer' ? { logo: undefined } : {}),
      flowTitle: row.flowTitle, submittedAt: row.submittedAt, timeZone: row.timeZone,
      resultsUrl: new URL(`/app/flows/${encodeURIComponent(row.flowId)}/results`, origin).href, details: { ...details, replyTo, unsubscribeUrl } })
    return { ...envelope, ...message, headers, ...(replyTo ? { replyTo } : {}), ...unsubscribe }
  }

  private async deliver(row: Due, claim: string, now: string) {
    let outcome: 'sent' | 'transient' | 'rejected' | 'unknown' | 'cancelled' = 'rejected'
    try {
      if (notificationSenderError(this.options.from, this.options.provider) ?? this.options.configurationFailure) throw new Error('Mail configuration is unavailable.')
      const message = await this.message(row, claim)
      const live = await this.db.prepare(`SELECT 1 FROM response_email_deliveries d JOIN response_email_subscriptions s ON s.id=d.subscription_id
        WHERE d.id=? AND d.status='sending' AND d.attempts=? AND ${responseEmailDeliveryLive}
        AND (d.response_id IS NULL OR EXISTS(SELECT 1 FROM flow_revisions cv WHERE cv.id=? AND cv.flow_id=s.flow_id AND cv.is_current=1))`)
        .bind(row.id, row.attempts, row.currentRevisionId).first()
      if (!live) outcome = 'cancelled'
      else {
        outcome = 'unknown'
        const result = await this.sender.send(message)
        outcome = result.status === 'accepted' || result.status === 'development' ? 'sent'
          : result.status === 'rate_limited' ? 'transient' : result.status === 'rejected' ? 'rejected' : 'unknown'
      }
    } catch { /* A transport exception has an unknown outcome. Preparation errors are definite refusals. */ }
    const retry = outcome === 'transient' ? retryInstant(row.firstAttempt!, row.attempts) : null
    const status = retry ? 'pending' : outcome === 'transient' || outcome === 'rejected' ? 'failed' : outcome
    await this.db.batch([
      this.db.prepare(`INSERT OR IGNORE INTO response_email_attempts(id,delivery_id,ordinal,event,created_at)
        SELECT ?,id,attempts,?,? FROM response_email_deliveries WHERE id=? AND status='sending' AND attempts=?`).bind(crypto.randomUUID(), outcome, now, row.id, row.attempts),
      this.db.prepare("UPDATE response_email_deliveries SET status=?,available_at=? WHERE id=? AND status='sending' AND attempts=?")
        .bind(status, retry ?? now, row.id, row.attempts),
    ])
  }
}
