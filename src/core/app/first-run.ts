import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import { ulid } from 'ulid'
import { neutralBrand } from '../features/brand/brand'
import { validateRevisionGraph } from '../features/flows/graph'
import { linearTemplateStructure, type TemplateQuestion } from '../features/flows/templates'
import { primaryWorkspaceId, validateWorkspaceSetup } from '../features/workspace/service'
import { ValidationError } from '../shared/errors'
import { evaluateFlowPolicies } from '../shared/flowPolicies'
import { choiceLimit } from '../shared/formLimits'
import { formSettings } from '../shared/hiddenFields'
import { resolveLinkPreview } from '../shared/linkPreview'
import { mountServerExtensions } from './mountExtensions.server'

function feedbackQuestions(offers: unknown): TemplateQuestion[] {
  const topics = new Map<string, string>()
  if (Array.isArray(offers)) {
    for (const [index, offer] of offers.entries()) {
      if (typeof offer?.name !== 'string') continue
      const label = offer.name.trim()
      if (label.includes('\u0000')) throw new ValidationError(`Feedback topic ${index + 1} contains a null character. Remove it and retry setup.`)
      if (label && label.length <= 160 && !topics.has(label.toLocaleLowerCase())) topics.set(label.toLocaleLowerCase(), label)
    }
  }
  const labels = [...topics.values()].slice(0, choiceLimit('dropdown'))
  return [
    { prompt: 'How was your experience?', questionType: 'single_choice', labels: ['Great', 'Good', 'Could be better'] },
    ...(labels.length ? [{ prompt: 'What are you giving feedback about?', questionType: 'dropdown' as const, labels }] : []),
    { prompt: 'What worked well or could be better?', questionType: 'long_text', helperText: 'Please leave out personal details.' },
  ]
}

export async function applyFirstRun(db: D1Database, content: FirstRunContent) {
  if (await db.prepare('SELECT 1 FROM workspaces LIMIT 1').first()) return
  const { name, timeZone } = validateWorkspaceSetup(content.name, content.timeZone)
  const now = new Date().toISOString()
  const waitlist = content.firstForm === 'waitlist'
  const slug = waitlist ? 'waitlist' : 'customer-feedback'
  const title = `${name} ${waitlist ? 'waitlist' : 'feedback'}`
  const flowId = ulid()
  const publishedId = waitlist ? null : ulid()
  const draftId = ulid()
  const questions: TemplateQuestion[] = waitlist
    ? [{ prompt: 'What is your work email?', questionType: 'email', helperText: 'We’ll use it to let you know when you can join.' }]
    : feedbackQuestions(content.offers)
  const { steps, choices } = linearTemplateStructure(questions, draftId, now)
  // Different offering labels can yield the same slug. Values only need to be
  // distinct within the question and stay stable through subsequent edits.
  for (const choice of choices) choice.value = `option-${choice.position + 1}`
  const policies = evaluateFlowPolicies({
    ...mountServerExtensions().flowPolicies,
    'response.review.v1': false,
    'response.identity.v1': 'anonymous-public-link',
  })
  const settings = formSettings(null)
  const issues = validateRevisionGraph(steps, choices, [], policies['flow.branch-selection.v1'], settings)
  if (issues.length) throw new Error(`Pencil's first form is invalid: ${issues.map(issue => issue.reason).join(' ')}`)
  const snapshot = JSON.stringify({ ...policies, linkPreview: resolveLinkPreview(settings, title, steps, undefined, '#fbfaf6') })

  const publishedStepIds = new Map(steps.map(step => [step.id, ulid()]))
  const allSteps = publishedId ? [...steps, ...steps.map(step => ({ ...step, id: publishedStepIds.get(step.id)!, revisionId: publishedId }))] : steps
  const allChoices = publishedId ? [...choices, ...choices.map(choice => ({ ...choice, id: ulid(), stepId: publishedStepIds.get(choice.stepId)! }))] : choices

  // Creating the first workspace is the claim. D1 commits the guarded form,
  // its revisions and the installer audit together, even across isolates.
  await db.batch([
    db.prepare(`INSERT INTO workspaces (id, name, time_zone, brand_configured, brand_accent, public_flow_slug, first_run_completed_at, created_at, updated_at)
      SELECT ?, ?, ?, 1, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM workspaces)`)
      .bind(primaryWorkspaceId, name, timeZone, neutralBrand.accent, waitlist ? null : slug, now, now, now),
    db.prepare(`INSERT INTO flows (id, workspace_id, slug, title, status, draft_version, last_activity_at, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, 1, ?, ?, ? WHERE changes() = 1`)
      .bind(flowId, primaryWorkspaceId, slug, title, waitlist ? 'draft' : 'open', now, now, now),
    db.prepare(`INSERT INTO flow_revisions (id, flow_id, number, state, title, published_at, is_current, policy_snapshot_json, created_at, updated_at)
      SELECT ?, id, 1, 'published', title, ?, 1, ?, ?, ? FROM flows WHERE id = ? AND ? IS NOT NULL
      UNION ALL
      SELECT ?, id, ?, 'draft', title, NULL, 0, NULL, ?, ? FROM flows WHERE id = ?`)
      .bind(publishedId, now, snapshot, now, now, flowId, publishedId, draftId, waitlist ? 1 : 2, now, now, flowId),
    db.prepare(`INSERT INTO flow_steps (id, revision_id, position, stable_id, kind, question_type, prompt, helper_text, required, next_step_stable_id, created_at, updated_at)
      SELECT json_extract(value, '$.id'), json_extract(value, '$.revisionId'), json_extract(value, '$.position'),
        json_extract(value, '$.stableId'), json_extract(value, '$.kind'), json_extract(value, '$.questionType'),
        json_extract(value, '$.prompt'), json_extract(value, '$.helperText'), json_extract(value, '$.required'),
        json_extract(value, '$.nextStepStableId'), ?, ?
      FROM json_each(?) WHERE EXISTS (SELECT 1 FROM flows WHERE id = ?)`)
      .bind(now, now, JSON.stringify(allSteps), flowId),
    db.prepare(`INSERT INTO choice_options (id, step_id, stable_id, value, label, position, created_at, updated_at)
      SELECT json_extract(value, '$.id'), json_extract(value, '$.stepId'), json_extract(value, '$.stableId'),
        json_extract(value, '$.value'), json_extract(value, '$.label'), json_extract(value, '$.position'), ?, ?
      FROM json_each(?) WHERE EXISTS (SELECT 1 FROM flows WHERE id = ?)`)
      .bind(now, now, JSON.stringify(allChoices), flowId),
    db.prepare(`INSERT INTO audit_entries (id, workspace_id, kind, actor_operator_id, subject_type, subject_id, details_json, created_at)
      SELECT ?, workspace_id, 'first_run.applied', NULL, 'flow', id, '{"source":"installer","revision":1}', ?
      FROM flows WHERE id = ?`)
      .bind(ulid(), now, flowId),
  ])
}
