import { formattedAnswer, interpolateAnswerRecall } from '../../shared/answerRecall'
import { ConflictError, NotFoundError } from '../../shared/errors'
import { formSettings, type ResponseContext } from '../../shared/hiddenFields'
import { matrixRows } from '../../shared/matrix'
import { isSignedAnswer, signatureAnswerSchema } from '../../shared/signatures'
import { createDatabase } from '../../platform/db/repository'
import { FlowRepository, publicChoices, publicRules, publicSteps } from '../flows'
import { unpaidResponseSql } from '../payments/admission'
import { runtimeAnswerValue, signedAnswersHash, type AnswerInput, type SignatureEvidence } from '../responses/server'
import { releasedSubmission } from './read'

const available = `${releasedSubmission} AND NOT ${unpaidResponseSql('r.id')}`

export async function signedSubmissionVersions(db: D1Database, workspaceId: string, flowId: string, responseId: string) {
  const rows = await db.prepare(`SELECT DISTINCT s.version FROM response_signatures s JOIN responses r ON r.id=s.response_id
    WHERE r.id=? AND r.workspace_id=? AND r.flow_id=? AND ${available} ORDER BY s.version DESC LIMIT 100`)
    .bind(responseId, workspaceId, flowId).all<{ version: number }>()
  return rows.results.map(({ version }) => version)
}

export async function signedSubmissionPdf(db: D1Database, workspaceId: string, flowId: string, responseId: string, version: number) {
  const result = await db.batch([
    db.prepare(`SELECT r.revision_id AS revisionId, f.title, f.number AS revisionNumber, f.form_settings_json AS settingsJson, v.answers_json AS answersJson, v.context_json AS contextJson
      FROM responses r JOIN response_versions v ON v.response_id=r.id JOIN flow_revisions f ON f.id=r.revision_id
      WHERE r.id=? AND r.workspace_id=? AND r.flow_id=? AND v.number=? AND ${available}`).bind(responseId, workspaceId, flowId, version),
    db.prepare(`SELECT s.step_id AS stepId, s.evidence_json AS evidenceJson FROM response_signatures s JOIN responses r ON r.id=s.response_id
      WHERE r.id=? AND r.workspace_id=? AND r.flow_id=? AND s.version=? AND ${available} ORDER BY s.step_id`).bind(responseId, workspaceId, flowId, version),
  ])
  const [snapshot] = result[0].results as { revisionId: string; revisionNumber: number; title: string; settingsJson: string | null; answersJson: string; contextJson: string }[]
  const signatures = result[1].results as { stepId: string; evidenceJson: string }[]
  if (!snapshot || !signatures.length) throw new NotFoundError('This signed submission is unavailable.')

  const stored = JSON.parse(snapshot.answersJson) as AnswerInput[]
  const digest = await signedAnswersHash(stored)
  const graph = await new FlowRepository(createDatabase(db), db).getRevisionGraph(snapshot.revisionId)
  const flow = { steps: publicSteps(graph.steps), choices: publicChoices(graph.steps, graph.choices), branchRules: publicRules(graph.rules), formSettings: formSettings(snapshot.settingsJson), hiddenContext: JSON.parse(snapshot.contextJson) as ResponseContext }
  const values = Object.fromEntries(stored.map(({ stepId, value }) => [stepId, runtimeAnswerValue(graph.steps.find(step => step.stableId === stepId), value)]))
  const recall = (text: string, stepId: string) => text.includes('{{') ? interpolateAnswerRecall(text, flow, values, stepId) : text
  const invalid = () => new ConflictError('The signed answers could not be verified for this version.')
  const signed = stored.filter(answer => isSignedAnswer(answer.value))
  if (signed.length !== signatures.length) throw invalid()
  const evidence = signatures.map(({ stepId, evidenceJson }) => {
    const step = flow.steps.find(step => step.id === stepId && step.questionType === 'signature')
    const { revisionId, statement, answersHash, signedAt, ...answer } = JSON.parse(evidenceJson) as SignatureEvidence
    if (!step || !signed.some(value => value.stepId === stepId) || revisionId !== snapshot.revisionId || statement !== step.questionSettings?.statement ||
      answersHash !== digest || !Number.isFinite(Date.parse(signedAt)) || !signatureAnswerSchema.safeParse(answer).success) throw invalid()
    return { label: recall(step.prompt, step.id), evidence: { ...answer, revisionId, statement, answersHash, signedAt } }
  })
  const answers = flow.steps.filter(step => Object.hasOwn(values, step.id)).map(step => {
    const label = (text: string) => recall(text, step.id)
    const choices = flow.choices.filter(choice => choice.stepId === step.id)
    const value = values[step.id]
    const display = step.questionType === 'matrix' ? matrixRows(step.questionSettings).filter(row => Object.hasOwn(value as object, row.id)).map(row => {
      const selected = (value as Record<string, string | string[]>)[row.id]
      const labels = [selected].flat().map(id => label(choices.find(choice => choice.id === id)!.label))
      return `${row.label}: ${labels.join(', ')}`
    }).join('\n') : formattedAnswer(step, choices, value, label)
    return { label: label(step.prompt), display }
  })
  const { renderSignedSubmission } = await import('./signature-pdf')
  return renderSignedSubmission({ title: snapshot.title, responseId, revisionId: snapshot.revisionId, revisionNumber: snapshot.revisionNumber, version, answers, signatures: evidence })
}
