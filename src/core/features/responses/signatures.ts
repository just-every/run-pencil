import { isSignedAnswer, signatureAnswerSchema, signatureConsentValid, type SignatureAnswer } from '../../shared/signatures'
import { ValidationError } from '../../shared/errors'
import { questionSettings, type StoredStep } from '../flows'
import type { AnswerInput } from './path'

export type SignatureEvidence = SignatureAnswer & {
  statement: string
  signedAt: string
  revisionId: string
  answersHash: string
}

/** v1 hashes the UTF-8 JSON of stored answers ordered by stable step ID.
 * Sort object keys recursively so JSON round-tripping through SQLite or an archive preserves the digest.
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]))
  }
  return value
}

export async function signedAnswersHash(answers: AnswerInput[]) {
  const ordered = answers.slice().sort((a, b) => a.stepId < b.stepId ? -1 : a.stepId > b.stepId ? 1 : 0)
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(ordered)))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function signatureEvidence(steps: StoredStep[], revisionId: string, submitted: AnswerInput[], stored: AnswerInput[], signedAt: string) {
  const signatures = stored.filter(answer => isSignedAnswer(answer.value))
  if (!signatures.length) return []
  const answersHash = await signedAnswersHash(stored)
  const byId = new Map(submitted.map(answer => [answer.stepId, answer.value]))
  return signatures.map(({ stepId }) => {
    const signer = signatureAnswerSchema.parse(byId.get(stepId))
    const statement = questionSettings(steps.find(step => step.stableId === stepId)!, []).value.statement
    if (!signatureConsentValid(statement)) throw new ValidationError('The published signature consent is invalid.')
    const evidence: SignatureEvidence = { ...signer, statement, signedAt, revisionId, answersHash }
    return { stepId, evidence }
  })
}

export type StoredSignatures = Awaited<ReturnType<typeof signatureEvidence>>

export async function paymentRetrySignatures(db: D1Database, responseId: string) {
  const { results } = await db.prepare(`SELECT s.step_id AS stepId, s.evidence_json AS evidenceJson FROM response_signatures s
    WHERE s.response_id=? AND s.version=(SELECT MAX(number) FROM response_versions WHERE response_id=s.response_id)`)
    .bind(responseId).all<{ stepId: string; evidenceJson: string }>()
  return new Map(results.map(({ stepId, evidenceJson }) => {
    const { statement, signedAt, revisionId, answersHash, ...answer } = JSON.parse(evidenceJson) as SignatureEvidence
    return [stepId, signatureAnswerSchema.parse(answer)]
  }))
}

export function signatureStatements(db: D1Database, responseId: string, signatures: StoredSignatures, gate: string, bindings: string[]) {
  return signatures.map(({ stepId, evidence }) =>
    db.prepare(`INSERT INTO response_signatures(response_id,version,step_id,signer_email,evidence_json)
      SELECT ?,MAX(v.number),?,?,? FROM response_versions v
      WHERE v.response_id=? AND ${gate} HAVING COUNT(*)>0`)
      .bind(responseId, stepId, evidence.email.toLowerCase(), JSON.stringify(evidence), responseId, ...bindings))
}

/** Run after writing the current answers, under the same admission/claim guard. */
export function signedVersionStatement(db: D1Database, responseId: string, required: boolean, gate: string, bindings: string[]) {
  return db.prepare(`INSERT INTO response_versions(response_id,number,answers_json,context_json,created_at)
    SELECT r.id,COALESCE((SELECT MAX(number)+1 FROM response_versions WHERE response_id=r.id),1),
      (SELECT json_group_array(json_object('stepId',step_id,'value',json(value_json))) FROM response_answers WHERE response_id=r.id),
      r.response_context_json,r.updated_at
    FROM responses r WHERE r.id=? AND ${gate}
      AND (? OR EXISTS (SELECT 1 FROM response_versions WHERE response_id=r.id))`)
    .bind(responseId, ...bindings, required ? 1 : 0)
}
