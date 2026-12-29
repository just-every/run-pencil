import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { ForbiddenError, NotFoundError } from '../../shared/errors'
import { isOtherAnswer, selectedChoiceIds } from '../../shared/otherChoices'
import { confirmationSql, type Confirmation } from '../notifications/server'
import { consent } from './follow-ups'

export type SignUpSelection = { flowId: string; changedSince?: string; after?: string; limit?: number }
export type Withheld = 'opted-out' | 'not-granted' | 'prefilled'
type Row = { responseId: string; revisionId: string; submittedAt: string; changedAt: string; optedOut: number; refused: number; confirmation: string | null }
/** What the owner needs to find the one that waits: never who it is. */
type HeldOrder = { submittedAt: string; paidAt: string | null; paidCents: number; environment: 'live' | 'test'; reason: string | null }
type Question = { revisionId: string; id: string; prompt: string; helperText: string | null; type: string; statement: string | null; prefilled: number }
type Answer = { responseId: string; questionId: string; value: string }

// Every email a person typed or was invited with, so a stop recorded for either counts.
const stopped = `(SELECT max(o.opted_out_at) FROM distribution_contacts o WHERE o.workspace_id=r.workspace_id AND o.opted_out_at IS NOT NULL AND (
  o.id=(SELECT p.contact_id FROM invitation_participants p WHERE p.id=r.participant_id)
  OR lower(o.email) IN (SELECT lower(trim(json_extract(a.value_json,'$'))) FROM response_answers a JOIN flow_steps s
    ON s.revision_id=r.revision_id AND s.stable_id=a.step_id AND s.question_type='email' WHERE a.response_id=r.id)))`
const eligible = `r.workspace_id=? AND r.flow_id=? AND r.source!='imported' AND r.is_test=0
  AND EXISTS(SELECT 1 FROM flow_steps s WHERE s.revision_id=r.revision_id AND s.question_type='email')`
const page = `SELECT r.id AS responseId,r.revision_id AS revisionId,r.completed_at AS submittedAt,
    ${stopped} IS NOT NULL AS optedOut,
    EXISTS(SELECT 1 FROM flow_steps s WHERE s.revision_id=r.revision_id AND s.question_type='consent'
      AND json_extract(s.question_settings_json,'$.purpose')='feedback_follow_up') AND COALESCE((${consent}),0)!=1 AS refused,
    ${confirmationSql} AS confirmation,
    max(r.updated_at,r.released_at,COALESCE((SELECT p.updated_at FROM response_payments p WHERE p.response_id=r.id),''),COALESCE(${stopped},''),
      COALESCE((SELECT d.updated_at FROM confirmation_deliveries d WHERE d.response_id=r.id AND d.status IN ('failed','unknown','cancelled')),'')) AS changedAt
  FROM responses r WHERE ${eligible} AND r.state='released' AND r.released_at IS NOT NULL AND r.id>?`
const chosen = `SELECT responseId FROM (${page}) WHERE changedAt>=? ORDER BY responseId LIMIT ?`

/** Who signed up on one form, with the answers they gave. Authority and evidence share one snapshot.
 * A stop, an unaccepted follow-up question or a link that filled the field in withholds the address, never the sign-up. */
export async function readSignUps(db: D1Database, workspaceId: string, query: SignUpSelection, delegation: D1Sql) {
  const { flowId, limit = 20 } = query, readAt = new Date().toISOString()
  const params = [workspaceId, flowId, query.after ?? '', query.changedSince ? new Date(query.changedSince).toISOString() : '']
  const [admitted, form, rows, questions, choices, answers] = await db.batch([
    db.prepare(delegation.sql).bind(...(delegation.params ?? [])),
    db.prepare(`SELECT EXISTS(SELECT 1 FROM flow_steps s JOIN flow_revisions v ON v.id=s.revision_id
        WHERE v.flow_id=f.id AND v.state='published' AND s.question_type='email') AS asks,
      (SELECT count(*) FROM responses r WHERE ${eligible} AND r.state='quarantined') AS held,
      (SELECT count(*) FROM responses r JOIN response_payments p ON p.response_id=r.id AND p.state='paid' WHERE ${eligible} AND r.state='quarantined') AS heldPaid,
      (SELECT json_group_array(json(item)) FROM (SELECT json_object('submittedAt',r.completed_at,
          'paidAt',(SELECT min(m.occurred_at) FROM payment_movements m WHERE m.response_id=r.id AND m.amount>0),
          'paidCents',COALESCE(p.total,p.amount),'environment',CASE p.livemode WHEN 1 THEN 'live' ELSE 'test' END,'reason',r.quarantine_reason) AS item
        FROM responses r JOIN response_payments p ON p.response_id=r.id AND p.state='paid' WHERE ${eligible} AND r.state='quarantined'
        ORDER BY r.completed_at,r.id LIMIT 20)) AS heldPaidOrders
      FROM flows f WHERE f.workspace_id=? AND f.id=?`).bind(workspaceId, flowId, workspaceId, flowId, workspaceId, flowId, workspaceId, flowId),
    db.prepare(`SELECT * FROM (${page}) WHERE changedAt>=? ORDER BY responseId LIMIT ?`).bind(...params, limit + 1),
    db.prepare(`SELECT s.revision_id AS revisionId,s.stable_id AS id,s.prompt,s.helper_text AS helperText,s.question_type AS type,
        json_extract(s.question_settings_json,'$.statement') AS statement,
        EXISTS(SELECT 1 FROM json_each(v.form_settings_json,'$.prefill') m WHERE json_extract(m.value,'$.stepId')=s.stable_id) AS prefilled
      FROM flow_steps s JOIN flow_revisions v ON v.id=s.revision_id
      WHERE s.kind='question' AND s.question_type!='matrix' AND s.revision_id IN (SELECT revision_id FROM responses WHERE id IN (${chosen}))
      ORDER BY s.position`).bind(...params, limit),
    db.prepare(`SELECT s.revision_id||c.stable_id AS id,c.label FROM choice_options c JOIN flow_steps s ON s.id=c.step_id
      WHERE s.revision_id IN (SELECT revision_id FROM responses WHERE id IN (${chosen}))`).bind(...params, limit),
    db.prepare(`SELECT a.response_id AS responseId,a.step_id AS questionId,a.value_json AS value
      FROM response_answers a WHERE a.response_id IN (${chosen})`).bind(...params, limit),
  ])
  const admission = (admitted.results as { disclose: number }[])[0]
  if (!admission) throw new ForbiddenError('Sign-ups require current owner authority.')
  if (!admission.disclose) return null
  const found = (form.results as { asks: number; held: number; heldPaid: number; heldPaidOrders: string }[])[0]
  if (!found?.asks) throw new NotFoundError('Choose a form whose published questions include an email address. For other answers use response_context.')
  const labels = new Map((choices.results as { id: string; label: string }[]).map(row => [row.id, row.label]))
  const items = (rows.results as Row[]).slice(0, limit).map(({ optedOut, refused, confirmation, ...row }) => ({
    ...row, optedOut: !!optedOut, confirmation: confirmation ? JSON.parse(confirmation) as Confirmation : null,
    answers: (questions.results as Question[]).filter(question => question.revisionId === row.revisionId).map(({ id, prompt, helperText, type, statement, prefilled }) => {
      const stored = (answers.results as Answer[]).find(item => item.responseId === row.responseId && item.questionId === id)
      const value = stored ? JSON.parse(stored.value) : null
      const withheld: Withheld | null = !stored || !['email', 'phone', 'postal_address'].includes(type) ? null
        : optedOut ? 'opted-out' : refused ? 'not-granted' : prefilled ? 'prefilled' : null
      // Labels are the company's own words. What a person wrote beside Other is theirs, and never passes for one.
      const otherText = !withheld && isOtherAnswer(value) ? value.otherText : null
      const field = { questionId: id, prompt, helperText, type, withheld, otherText }
      if (withheld || !stored) return { ...field, value: null, labels: [] }
      if (type === 'consent') return { ...field, value: value.accepted as boolean, labels: statement ? [statement] : [] }
      if (type === 'full_name') return { ...field, value: [value.given, value.family].filter(Boolean).join(' '), labels: [] }
      const picked = selectedChoiceIds(value).flatMap(choice => labels.get(row.revisionId + choice) ?? [])
      return picked.length ? { ...field, value: isOtherAnswer(value) ? value.choiceIds : value, labels: picked } : { ...field, value, labels: [] }
    }),
  }))
  return { flowId, readAt, held: found.held, heldPaid: found.heldPaid, heldPaidOrders: JSON.parse(found.heldPaidOrders) as HeldOrder[], items, next: rows.results.length > limit ? items.at(-1)!.responseId : null }
}
