import type { ChoiceOption, FlowStep } from '../../app/api'
import { formattedAnswer } from '../../shared/answerRecall'
import { matrixRows } from '../../shared/matrix'
import { ConflictError, NotFoundError } from '../../shared/errors'
import type { ApprovalScope } from './approvalPlan'
import type { ExternalApproval } from './approvalModel'
import { readyApproval } from './approvalAccess'

const encoder = new TextEncoder()
const lifetime = 7 * 24 * 60 * 60 * 1000
const unavailable = () => new NotFoundError('This approval link is unavailable.')
const linkScope = (responseId: string, stepId: string, nonce: string) => encoder.encode(JSON.stringify(['submission-approval', responseId, stepId, nonce]))
const key = (secret: string) => crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

export async function issueApprovalLink(db: D1Database, secret: string, scope: ApprovalScope, responseId: string, stepId: string) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)))
  const expiresAt = new Date(Date.now() + lifetime).toISOString()
  const signature = await crypto.subtle.sign('HMAC', await key(secret), linkScope(responseId, stepId, nonce))
  const row = await db.prepare(`INSERT INTO submission_approval_links(step_id,nonce,expires_at)
    SELECT s.id,?,? FROM submission_approval_steps s JOIN responses r ON r.id=s.response_id
    WHERE s.id=? AND r.id=? AND r.workspace_id=? AND r.flow_id=? AND s.external_name IS NOT NULL AND ${readyApproval}
    ON CONFLICT(step_id) DO UPDATE SET nonce=excluded.nonce,expires_at=excluded.expires_at RETURNING step_id`)
    .bind(nonce, expiresAt, stepId, responseId, scope.workspaceId, scope.flowId).first()
  if (!row) throw new ConflictError('This external approval is no longer ready to share.')
  return { path: `/approval/${encodeURIComponent(responseId)}/${encodeURIComponent(stepId)}#${nonce}.${hex(new Uint8Array(signature))}`, expiresAt }
}

export async function verifyApprovalLink(secret: string, responseId: string, stepId: string, token: string) {
  const [nonce, mac] = token.split('.')
  const signature = Uint8Array.from(mac.match(/../g)!, byte => Number.parseInt(byte, 16))
  if (!await crypto.subtle.verify('HMAC', await key(secret), signature, linkScope(responseId, stepId, nonce))) throw unavailable()
  return nonce
}

export const validApprovalGrant = "l.nonce=? AND l.expires_at>? AND s.external_name IS NOT NULL"

type ExternalField = { step: FlowStep; choices: ChoiceOption[]; value: unknown }
function visibleField({ step, choices, value }: ExternalField) {
  let answer = null
  if (value !== null) {
    if (step.questionType === 'matrix') {
      const selections = value as Record<string, string>
      answer = matrixRows(step.questionSettings ?? {}).flatMap(row => {
        const choice = choices.find(option => option.id === selections[row.id])
        return choice ? [`${row.label}: ${choice.label}`] : []
      }).join('\n')
    } else {
      const retained = step.questionType === 'consent' ? (value as { accepted: boolean }).accepted : value
      answer = formattedAnswer(step, choices, retained, label => label)
    }
  }
  // A published label may recall answers. External review always uses its static label.
  return { id: step.id, label: step.prompt, answer }
}

export async function readExternalApproval(db: D1Database, responseId: string, stepId: string, nonce: string): Promise<ExternalApproval> {
  const row = await db.prepare(`SELECT s.external_name AS reviewer, (
      SELECT json_group_array(json_object(
        'step',json_object('id',f.stable_id,'position',f.position,'questionType',f.question_type,'prompt',f.prompt,
          'questionSettings',json(f.question_settings_json)),
        'choices',json((SELECT json_group_array(json_object('id',c.stable_id,'label',c.label)) FROM choice_options c WHERE c.step_id=f.id)),
        'value',json(a.value_json)) ORDER BY f.position)
      FROM json_each(s.allowed_fields_json) picked
      JOIN flow_steps f ON f.revision_id=r.revision_id AND f.stable_id=picked.value AND f.kind='question'
      LEFT JOIN response_answers a ON a.response_id=r.id AND a.step_id=f.stable_id
    ) AS fieldsJson
    FROM submission_approval_steps s JOIN responses r ON r.id=s.response_id
    JOIN submission_approval_links l ON l.step_id=s.id
    WHERE r.id=? AND s.id=? AND ${validApprovalGrant} AND ${readyApproval}`)
    .bind(responseId, stepId, nonce, new Date().toISOString()).first<{ reviewer: string; fieldsJson: string }>()
  if (!row) throw unavailable()
  return { reviewer: row.reviewer, fields: (JSON.parse(row.fieldsJson) as ExternalField[]).map(visibleField) }
}
