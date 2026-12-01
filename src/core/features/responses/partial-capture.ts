import { answerIssue, isUnanswered } from '../../shared/answers'
import { formLimits } from '../../shared/formLimits'
import { ValidationError } from '../../shared/errors'
import { visiblePath } from '../../shared/flowPath'
import { responseScreens } from '../../shared/screenLayout'
import type { PublicFlow } from '../../app/api'
import { sessionCollectorAdmissionSql } from '../collectors'
import type { IdentityInput } from '../flows'
import type { AnswerInput } from './path'

export type PartialAdvance = IdentityInput & { answers: AnswerInput[]; invitationToken?: string; prefillProof?: string }

type PartialPath = Pick<PublicFlow, 'steps' | 'choices' | 'branchRules' | 'branchSelection' | 'hiddenContext' | 'formSettings' | 'presentation' | 'reviewBeforeSubmit'>

/** Bind automatic capture to the respondent's invitation without putting a participant ID in session metrics. */
export async function partialInvitationSessionToken(nonce: string, participantId: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${nonce}\0${participantId}`))
  return `p.${nonce}.${Buffer.from(digest).toString('hex')}`
}

export function completedPartialPath(flow: PartialPath, stepId: string, answers: AnswerInput[]) {
  const values = Object.fromEntries(answers.map(answer => [answer.stepId, answer.value]))
  const screens = responseScreens(flow.steps, visiblePath(flow, values), flow.presentation)
  const target = screens.findIndex(screen => screen.steps[0]?.id === stepId)
  if (target < 1 || new Set(answers.map(answer => answer.stepId)).size !== answers.length) {
    throw new ValidationError('Partial answers must describe the completed screens before the next screen.')
  }
  const review = screens[target].steps[0].kind === 'completion'
  if (review && !flow.reviewBeforeSubmit) throw new ValidationError('Submit the response to finish this form.')
  const lastStepId = review ? screens[target - 1].steps[0].id : stepId
  const questions = screens.slice(0, target).flatMap(screen => screen.steps).filter(step => step.kind === 'question')
  const completed = new Set(questions.map(step => step.id))
  if (answers.some(answer => !completed.has(answer.stepId))) {
    throw new ValidationError('Only answers on completed screens can be kept.')
  }
  for (const step of questions) {
    const issue = answerIssue(step, flow.choices.filter(choice => choice.stepId === step.id).map(choice => choice.id), values[step.id], flow.formSettings?.text)
    if (issue) throw new ValidationError(`“${step.prompt}”: ${issue}`, [{ stepId: step.id, reason: issue }])
  }
  return { completed, lastStepId, answers: answers.filter(answer => !isUnanswered(answer.value)) }
}

type PartialWrite = {
  sessionId: string; slug: string; revisionId: string; sessionTokenHash: string; stepStableId: string
  now: string; participantId: string | null; identityJson: string; answers: AnswerInput[]
}

function* answerChunks(answers: AnswerInput[]) {
  const encoder = new TextEncoder()
  let rows: string[] = []
  let bytes = 2
  for (const { stepId, value } of answers) {
    const row = JSON.stringify([stepId, JSON.stringify(value)])
    const size = encoder.encode(row).byteLength + 1
    if (rows.length && bytes + size > 512 * 1024) {
      yield `[${rows.join(',')}]`
      rows = []
      bytes = 2
    }
    rows.push(row)
    bytes += size
  }
  if (rows.length) yield `[${rows.join(',')}]`
}

export async function advanceWithPartial(db: D1Database, input: PartialWrite, progress: (captureId: string) => D1PreparedStatement) {
  const { sessionId, slug, revisionId, sessionTokenHash, stepStableId, now, participantId, identityJson, answers } = input
  const captureId = crypto.randomUUID()
  const collector = sessionCollectorAdmissionSql('s.id', 'f.id', now, 's.source')
  const ownsCapture = 'EXISTS (SELECT 1 FROM partial_responses WHERE session_id=? AND capture_id=?)'
  const results = await db.batch([
    db.prepare(`INSERT INTO partial_responses(session_id,revision_id,last_step_id,capture_id,participant_id,identity_json,created_at,updated_at,expires_at)
      SELECT s.id,s.revision_id,?,?,?,?,s.created_at,?,strftime('%Y-%m-%dT%H:%M:%fZ',s.created_at,?)
      FROM respondent_sessions s JOIN flow_revisions r ON r.id=s.revision_id JOIN flows f ON f.id=r.flow_id
      WHERE s.id=? AND s.revision_id=? AND s.session_token_hash=? AND f.slug=? AND s.completed_at IS NULL AND s.expires_at>?
        AND s.partial_capture_ended=0 AND json_extract(r.form_settings_json,'$.partialResponses')=1
        AND f.status IN ('open','closed') AND r.admission_closed_at IS NULL AND (r.deadline_at IS NULL OR r.deadline_at>?)
        AND NOT EXISTS(SELECT 1 FROM responses WHERE session_id=s.id)
        AND (s.source!='invitation' OR EXISTS(SELECT 1 FROM invitation_participants p
          JOIN invitation_launch_collector lc ON lc.launch_id=p.launch_id JOIN session_collector sc ON sc.collector_id=lc.collector_id
          WHERE p.id=? AND p.revision_id=r.id AND p.token IS NOT NULL AND p.response_status!='completed' AND sc.session_id=s.id))
        AND ${collector.sql}
      ON CONFLICT(session_id) DO UPDATE SET last_step_id=excluded.last_step_id,capture_id=excluded.capture_id,
        identity_json=excluded.identity_json,updated_at=excluded.updated_at
      WHERE partial_responses.participant_id IS excluded.participant_id
      RETURNING session_id`).bind(stepStableId, captureId, participantId, identityJson, now, `+${formLimits.respondentSessions.retentionDays} days`, sessionId, revisionId, sessionTokenHash, slug, now, now, participantId, ...collector.params),
    progress(captureId),
    db.prepare(`DELETE FROM partial_response_answers WHERE session_id=? AND ${ownsCapture}
      AND step_id NOT IN (SELECT value FROM json_each(?))`).bind(sessionId, sessionId, captureId, JSON.stringify(answers.map(answer => answer.stepId))),
    ...Array.from(answerChunks(answers), chunk => db.prepare(`INSERT INTO partial_response_answers(session_id,step_id,value_json)
      SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?) WHERE ${ownsCapture}
      ON CONFLICT(session_id,step_id) DO UPDATE SET value_json=excluded.value_json
      WHERE partial_response_answers.value_json IS NOT excluded.value_json`).bind(sessionId, chunk, sessionId, captureId)),
    ...(answers.length ? [] : [db.prepare('DELETE FROM partial_responses WHERE session_id=? AND capture_id=?').bind(sessionId, captureId)]),
  ])
  return results[0].results.length === 1
}
