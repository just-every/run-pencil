import { ulid } from 'ulid'
import { ValidationError } from '../../shared/errors'
import { privacyEmailHash } from '../../shared/privacyIdentity'
import { validCheckoutUrl } from '../embedding'
import { hashResumeValue, resumeBearer } from '../resuming'
import { eligible, eligibleForEnd, joins, rows } from './resume-eligibility'

export type OptIn = { invitationToken: string; sessionId: string; sessionToken: string } & (
  { kind: 'form'; commandKey: string } | { kind: 'checkout'; checkoutSessionId: string }
)

export class ResumeRequests {
  constructor(protected readonly db: D1Database, protected readonly secret: string, readonly available: boolean) {}

  async optIn(slug: string, input: OptIn) {
    const denied = new ValidationError('Reminder unavailable. Use the original email invitation and save to that same mailbox. Your progress is unchanged.')
    if (!this.available) throw denied
    const invitation = await this.db.prepare('SELECT id,email_snapshot AS address FROM invitation_participants WHERE token=?')
      .bind(input.invitationToken).first<{ id: string; address: string }>()
    if (!invitation?.address) throw denied
    const form = input.kind === 'form'
    const sessionHash = await hashResumeValue(input.sessionToken)
    const id = ulid(), at = new Date().toISOString()
    const proof = form
      ? 'ss.session_token_hash=? AND sv.command_key=? AND sv.privacy_email_hash=?'
      : 'res.session_token_hash=? AND pay.checkout_session_id=? AND res.session_id=?'
    const values = form ? [sessionHash, input.commandKey, await privacyEmailHash(invitation.address)]
      : [sessionHash, input.checkoutSessionId, input.sessionId]
    // Only a successful opt-in replaces the original scheduled reminder.
    // A replay never reopens a withdrawn or consumed request.
    const [insert] = await this.db.batch([
      this.db.prepare(`INSERT INTO resume_reminders(id,workspace_id,flow_id,revision_id,participant_id,kind,save_id,response_id,
        attempt,contact_version,expires_at,requested_at)
        SELECT ?,r.workspace_id,r.flow_id,r.revision_id,r.participant_id,r.kind,r.save_id,r.response_id,
          r.attempt,r.contact_version,r.expires_at,? FROM (
          SELECT i.workspace_id,v.flow_id,i.revision_id,i.id AS participant_id,? AS kind,c.updated_at AS contact_version,
            NULL AS withdrawn_at,${form ? 'sv.session_id' : 'NULL'} AS save_id,${form ? 'NULL' : 'res.id'} AS response_id,
            ${form ? 'NULL' : 'pay.attempt'} AS attempt,${form ? 'sv.expires_at' : 'pay.checkout_expires_at'} AS expires_at
          FROM invitation_participants i JOIN flow_revisions v ON v.id=i.revision_id
          JOIN distribution_contacts c ON c.id=i.contact_id
          ${form ? 'JOIN respondent_saves sv ON sv.session_id=?' : 'JOIN responses res ON res.participant_id=i.id JOIN response_payments pay ON pay.response_id=res.id'}
          WHERE i.id=? AND i.token=? AND i.email_snapshot=?
        ) r ${joins} WHERE f.slug=? AND ${proof} AND ${eligible}
        ON CONFLICT(participant_id,kind) DO NOTHING RETURNING id`)
        .bind(id, at, input.kind, ...(form ? [input.sessionId] : []), invitation.id, input.invitationToken, invitation.address, slug, ...values),
      this.db.prepare(`UPDATE mail_deliveries SET status='cancelled',reason='Replaced by respondent request.',updated_at=?
        WHERE participant_id=? AND kind='reminder' AND status='pending' AND EXISTS(SELECT 1 FROM resume_reminders WHERE id=?)`)
        .bind(at, invitation.id, id),
    ])
    if (!insert.results.length) {
      const retry = await this.db.prepare(`SELECT r.id ${rows} WHERE p.token=? AND f.slug=? AND r.kind=? AND ${proof}
        AND ${form ? 'r.save_id=?' : 'r.attempt=pay.attempt'} AND ${eligible}`)
        .bind(input.invitationToken, slug, input.kind, ...values, ...(form ? [input.sessionId] : [])).first()
      if (!retry) throw denied
    }
    return { requested: true }
  }

  async withdraw(slug: string, invitationToken: string) {
    await this.db.prepare(`UPDATE resume_reminders SET withdrawn_at=?,token_hash=NULL,version=version+1,reason='withdrawn',
      delivery=CASE WHEN delivery IN ('requested','queued') THEN 'cancelled' ELSE delivery END
      WHERE withdrawn_at IS NULL AND participant_id=(SELECT id FROM invitation_participants WHERE token=?)
        AND flow_id=(SELECT id FROM flows WHERE slug=?)`).bind(new Date().toISOString(), invitationToken, slug).run()
    return { cancelled: true }
  }

  // This capability is distinct from both the invitation and a normal save.
  // Never call checkout(), settle() or cancel() when returning to Stripe.
  async redeem(slug: string, token: string) {
    const access = `${rows} WHERE f.slug=? AND r.token_hash=? AND r.delivery IN ('accepted','unknown') AND ${eligibleForEnd}`
    const hash = await hashResumeValue(token)
    const row = await this.db.prepare(`SELECT r.save_id,sv.command_key,sv.token_hash,pay.checkout_url,r.response_id,r.attempt,ca.ending_at ${access}`)
      .bind(slug, hash).first<{ save_id: string | null; command_key: string; token_hash: string; checkout_url: string; response_id: string; attempt: number; ending_at: string | null }>()
    if (!row) return
    if (!row.save_id) return validCheckoutUrl(row.checkout_url) ? {
      checkout: { responseId: row.response_id, attempt: row.attempt,
        // Repeat live authority inside the write that claims this End.
        guard: { sql: `SELECT 1 ${access} AND r.response_id=? AND r.attempt=?`, params: [slug, hash, row.response_id, row.attempt] } },
      checkoutUrl: row.ending_at ? undefined : row.checkout_url,
    } : undefined
    const original = await resumeBearer(this.secret, row.save_id, row.command_key)
    if (await hashResumeValue(original) === row.token_hash) return { original }
  }
}
