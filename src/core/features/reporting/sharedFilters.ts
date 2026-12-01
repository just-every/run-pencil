import { NotFoundError } from '../../shared/errors'
import { crossableQuestionTypes, resolveDimension } from './crosstabDimensions'
import type { LedgerFilter } from './repository'
import type { StoredSavedView } from './savedRepository'

const sources = { direct: 'Direct link', embed: 'Embed', invitation: 'Invitation', unknown: 'Historical source unavailable', imported: 'Imported' }
const devices = { mobile: 'Mobile', tablet: 'Tablet', desktop: 'Desktop', unknown: 'Unknown' }
const participants = { eligible: 'Eligible', 'opted-out': 'Opted out', bounced: 'Bounced' }

/** Use authored labels and fixed choices. Filters may themselves contain respondent data. */
export async function sharedFilters(db: D1Database, view: StoredSavedView, filter: LedgerFilter & { revisionId: string }): Promise<string[]> {
  const revision = await db.prepare("SELECT number FROM flow_revisions WHERE id=? AND flow_id=? AND state='published'")
    .bind(filter.revisionId, view.flowId).first<{ number: number }>()
  if (!revision) throw new NotFoundError('This published revision is unavailable.')

  const labels = [`Revision ${revision.number}`, 'Released responses']
  if (filter.source) labels.push(`Source · ${sources[filter.source]}`)
  if (filter.deviceClass) labels.push(`Device · ${devices[filter.deviceClass]}`)
  if (filter.participantStatus) labels.push(`Participant status · ${participants[filter.participantStatus]}`)
  if (filter.from) labels.push(`Submitted from · ${filter.from}`)
  if (filter.to) labels.push(`Submitted through · ${filter.to}`)
  if (filter.collectorId) {
    const collector = await db.prepare('SELECT name FROM collectors WHERE id=? AND flow_id=?')
      .bind(filter.collectorId, view.flowId).first<{ name: string }>()
    labels.push(`Collector · ${collector?.name ?? 'Unavailable collector'}`)
  }
  if (filter.codeId) {
    const code = await db.prepare('SELECT label FROM workspace_codes WHERE id=? AND workspace_id=?')
      .bind(filter.codeId, view.workspaceId).first<{ label: string }>()
    labels.push(`Response code · ${code?.label ?? 'Unavailable code'}`)
  }
  if (filter.search) labels.push('Response search · Term withheld')
  if (filter.workflowStatus) {
    const status = await db.prepare('SELECT name FROM submission_statuses WHERE id=? AND flow_id=?')
      .bind(filter.workflowStatus, view.flowId).first<{ name: string }>()
    labels.push(`Workflow status · ${status?.name ?? (filter.workflowStatus === 'new' ? 'New' : 'Unavailable status')}`)
  }
  if (filter.workflowAssignee) labels.push(filter.workflowAssignee === 'unassigned' ? 'Workflow assignee · Unassigned' : 'Workflow assignee · Name withheld')
  if (filter.workflowTag) labels.push('Workflow tag · Value withheld')
  if (filter.answerStepId && filter.answerValue !== undefined) labels.push(await answerLabel(db, view.flowId, filter.revisionId, filter.answerStepId, filter.answerValue))
  return labels
}

async function answerLabel(db: D1Database, flowId: string, revisionId: string, stepId: string, value: string) {
  if (stepId.startsWith('hidden:')) return 'Hidden-field filter · Field and value withheld'
  if (stepId.startsWith('variable:')) return 'Calculated-value filter · Value withheld'
  const step = await db.prepare("SELECT prompt, question_type AS type FROM flow_steps WHERE revision_id=? AND stable_id=? AND kind='question'")
    .bind(revisionId, stepId).first<{ prompt: string; type: string }>()
  if (!step) return 'Answer filter · Value withheld'
  const fixed = crossableQuestionTypes.includes(step.type) && step.type !== 'number' && step.type !== 'date'
  const categories = fixed ? (await resolveDimension(db, flowId, revisionId, `question:${stepId}`)).categories : undefined
  const label = categories?.find(category => category.key === value)?.label
  return `Answer on ${step.prompt} · ${label ?? 'Value withheld'}`
}
