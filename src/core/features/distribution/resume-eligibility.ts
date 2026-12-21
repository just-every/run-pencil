import { invitationCollectorAdmissionSql } from '../collectors'
import { currentRecipient, senderActive } from './eligibility'
import { noConflict } from '../payments'
import { admittedResponseSql } from '../payments/admission'

// The same live test governs opt-in, discovery, authorization, the atomic
// mail claim and redemption. All identifiers here are application constants.
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
const collector = invitationCollectorAdmissionSql('p.launch_id', 'f.id', '').sql.replace('?', now)
export const joins = `
  JOIN invitation_participants p ON p.id=r.participant_id AND p.revision_id=r.revision_id AND p.workspace_id=r.workspace_id
  JOIN invitation_launches l ON l.id=p.launch_id AND l.workspace_id=r.workspace_id AND l.revision_id=r.revision_id
  JOIN flow_revisions v ON v.id=r.revision_id AND v.flow_id=r.flow_id
  JOIN flows f ON f.id=r.flow_id AND f.workspace_id=r.workspace_id
  LEFT JOIN distribution_contacts c ON c.id=p.contact_id AND c.workspace_id=r.workspace_id
  LEFT JOIN respondent_saves sv ON sv.session_id=r.save_id AND sv.participant_id=p.id AND sv.revision_id=v.id
  LEFT JOIN respondent_sessions ss ON ss.id=sv.session_id AND ss.revision_id=v.id
  LEFT JOIN responses res ON res.participant_id=p.id
  LEFT JOIN response_payments pay ON pay.response_id=res.id
  LEFT JOIN checkout_attempts ca ON ca.response_id=res.id AND ca.attempt=pay.attempt`
export const rows = 'FROM resume_reminders r ' + joins

// Keep the launch authority in a separate CASE arm. Folding it into
// the contact checks exceeds D1's expression depth on approved claims.
const progressFor = (allowEnding: boolean) => `CASE
  WHEN r.kind='checkout' AND pay.state IN ('paid','partially_refunded','refunded') THEN 'paid'
  WHEN p.response_status='completed' THEN 'completed'
  WHEN r.withdrawn_at IS NOT NULL THEN 'withdrawn'
  WHEN r.expires_at<=${now} THEN 'expired'
  WHEN f.status='archived' THEN 'archived'
  WHEN v.state!='published' OR v.is_current!=1 THEN 'superseded'
  WHEN (v.admission_closed_at IS NOT NULL AND v.admission_close_reason='deadline') OR v.deadline_at<=${now} THEN 'deadline'
  WHEN (v.admission_closed_at IS NOT NULL AND v.admission_close_reason='target') OR (v.target_completed_responses IS NOT NULL AND
    (SELECT count(*) FROM responses admitted WHERE admitted.revision_id=v.id AND ${admittedResponseSql('admitted')})>=v.target_completed_responses)
    THEN 'target'
  WHEN f.status!='open' OR v.admission_closed_at IS NOT NULL THEN 'closed'
  WHEN NOT ${collector} THEN 'collector'
  WHEN NOT ${senderActive} OR ${currentRecipient('v')} IS NOT 1 THEN 'suppressed'
  WHEN c.id IS NULL OR c.opted_out_at IS NOT NULL OR c.updated_at!=r.contact_version
    OR p.delivery_status!='sent' OR p.opt_out_token IS NULL OR p.token IS NULL OR p.email_snapshot IS NULL
    OR c.email!=p.email_snapshot COLLATE NOCASE OR coalesce(json_extract(l.policy_json,'$.channel'),'email')!='email'
    OR NOT EXISTS(SELECT 1 FROM mail_deliveries WHERE participant_id=p.id AND kind='invitation' AND status='sent')
    OR EXISTS(SELECT 1 FROM mail_deliveries WHERE participant_id=p.id AND kind='reminder' AND status NOT IN ('pending','cancelled'))
    THEN 'suppressed'
  WHEN r.kind='form' AND res.id IS NULL AND sv.delivery_state='sent' AND sv.token_hash IS NOT NULL
    AND sv.expires_at=r.expires_at AND sv.expires_at>${now} AND ss.expires_at>${now} AND ss.source='invitation' AND ss.completed_at IS NULL
    THEN 'unfinished'
  WHEN r.kind='checkout' AND res.id=r.response_id AND res.revision_id=v.id AND res.workspace_id=r.workspace_id
    AND res.state='released' AND res.is_test=0 AND res.source='invitation' AND res.notification_eligible=1
    AND pay.provider='stripe' AND pay.attempt=r.attempt AND pay.state='pending' AND pay.checkout_expires_at=r.expires_at
    AND ${noConflict('res.id')} AND ${allowEnding ? '1' : 'ca.ending_at IS NULL'}
    AND pay.checkout_session_id=ca.session_id AND ca.ended_at IS NULL AND pay.payment_intent_id IS NULL AND pay.checkout_url LIKE 'https://checkout.stripe.com/%' AND pay.return_token_hash IS NOT NULL
    THEN 'unfinished'
  WHEN r.kind='checkout' THEN 'checkout_unavailable'
  ELSE 'save_unavailable' END`

export const progress = progressFor(false)
export const eligibleForEnd = `(${progressFor(true)})='unfinished'`
export const eligible = `(${progress})='unfinished'`
