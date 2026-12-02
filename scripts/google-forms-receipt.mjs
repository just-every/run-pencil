import { isDeepStrictEqual } from 'node:util'

export class MoveInError extends Error {}

// Count the original forms.get entities independently of Pencil's reconstructed steps.
// Grid rows are source questions and share the group's single set of column options.
function definitionCounts(definition, review, historyById) {
  if (!definition) return {}
  const definitionQuestions = { in: 0, carried: 0, reportedNotCarried: 0 }
  const definitionChoices = { in: 0, carried: 0, reportedNotCarried: 0 }
  const planned = new Map(review.questions.map(step => [step.sourceId, step]))
  const omissions = new Set(review.report.filter(item => item.state === 'unsupported').map(item => item.location))
  for (const [index, item] of JSON.parse(definition).items.entries()) {
    const location = `/items/${index}`
    const group = item.questionGroupItem
    if (group) {
      definitionQuestions.in += group.questions.length
      definitionQuestions.reportedNotCarried += group.questions.filter((_, i) => omissions.has(`${location}/questionGroupItem/questions/${i}`)).length
      const choices = group.grid?.columns?.options?.length ?? 0
      definitionChoices.in += choices
      if (omissions.has(location)) definitionChoices.reportedNotCarried += choices
      continue
    }
    const question = item.questionItem?.question
    if (!question) continue
    definitionQuestions.in++
    const options = question.choiceQuestion?.options ?? []
    definitionChoices.in += options.length
    if (omissions.has(location)) {
      definitionQuestions.reportedNotCarried++
      definitionChoices.reportedNotCarried += options.length
      continue
    }
    const native = historyById.get(planned.get(question.questionId)?.id)
    if (!native) continue
    definitionQuestions.carried++
    const settings = JSON.parse(native.settingsJson ?? '{}')
    const labels = native.questionType === 'yes_no'
      ? [settings.importYesLabel, settings.importNoLabel]
      : native.choices.map(choice => choice.label)
    definitionChoices.carried += options.filter(option => labels.includes(option.value)).length
  }
  return { definitionQuestions, definitionChoices }
}

function reportedChanges(review) {
  return review.report.filter(item => item.state !== 'imported' && !item.location.startsWith('/csv/columns/'))
}

export function reviewReceipt(review) {
  const { rows, columns } = review.google.inventory
  const mapping = new Map(review.columns.map(({ column, target }) => [column, target]))
  const sourceIds = new Map(review.questions.map(({ id, sourceId }) => [id, sourceId]))
  const { timeZone, dateOrder, firstTimestamp, lastTimestamp } = review.google
  return {
    interpretation: { timeZone, dateOrder, firstTimestamp, lastTimestamp },
    flowId: review.flowId,
    jobId: review.jobId,
    fingerprint: review.fingerprint,
    plannedAt: review.plannedAt,
    rows: { in: rows, planned: review.responseCount, blocked: rows - review.responseCount },
    columns: columns.map(({ column, nonblank, omittedReason }) => ({
      column, in: nonblank, target: mapping.get(column), sourceId: sourceIds.get(mapping.get(column)), ...(omittedReason ? { omittedReason } : {}),
    })),
    changes: reportedChanges(review),
    errors: review.rowErrors,
  }
}

function sameChoices(expected, actual) {
  return expected.length === actual.length && expected.every(({ id, label }, index) =>
    actual[index].id === id && actual[index].label === label)
}

export async function reconcile(call, review, job, draft, replay, definition) {
  const path = `/api/app/flows/${review.flowId}`
  const ledger = await call(`${path}/ledger?source=imported`)
  const revision = ledger.revisions.find(revision => revision.number === 1)
  if (!revision) throw new MoveInError('The closed historical revision is missing.')
  const questions = await call(`${path}/questions?source=imported&revisionId=${revision.id}`)
  const current = draft.steps.filter(step => step.kind === 'question')
  const history = questions.filter(question => question.questionType)
  const expectedCurrent = review.questions.filter(question => !question.historicalOnly)
  const historyById = new Map(history.map(question => [question.id, question]))
  const inventory = review.google.inventory
  const targets = new Map(review.columns.map(({ column, target }) => [column, target]))
  const columns = inventory.columns.map(({ column, nonblank, omittedReason }) => {
    const target = targets.get(column)
    const question = historyById.get(target)
    const carried = target === 'submittedAt' ? ledger.total : question?.answered ?? 0
    const reportedNotCarried = omittedReason ? nonblank : 0
    const mismatch = carried + reportedNotCarried === nonblank ? undefined
      : target !== 'submittedAt' && !question ? 'The expected historical question is missing.'
      : 'The native results differ from the reviewed source cell count.'
    return {
      column, in: nonblank, carried, reportedNotCarried,
      ...(omittedReason ? { reason: omittedReason } : {}),
      ...(mismatch ? { mismatch } : {}),
    }
  })
  const sourceCounts = definitionCounts(definition, review, historyById)
  const counts = {
    ...sourceCounts,
    forms: { in: 1, carried: draft.flow.id === review.flowId ? 1 : 0, reportedNotCarried: 0 },
    draftQuestions: { planned: expectedCurrent.length, carried: current.length },
    historicalQuestions: { planned: review.questions.length, carried: history.length },
    choices: {
      planned: review.questions.reduce((n, question) => n + question.choices.length, 0),
      carried: history.reduce((n, question) => n + question.choices.length, 0),
    },
    responses: { in: inventory.rows, carried: ledger.total, reportedNotCarried: 0 },
    columns,
  }
  const draftMatches = draft.flow.title === review.title && current.length === expectedCurrent.length &&
    expectedCurrent.every((expected, index) => {
      const step = current[index]
      return step.id === expected.id && step.prompt === expected.prompt && step.questionType === expected.questionType &&
        step.required === expected.required && step.helperText === expected.helperText && step.nextStepId === expected.next &&
        isDeepStrictEqual(step.questionSettings, expected.settings) &&
        sameChoices(expected.choices, draft.choices.filter(option => option.stepId === step.id))
    })
  const historyMatches = history.length === review.questions.length && review.questions.every((expected, index) => {
    const step = history[index]
    return step.id === expected.id && step.prompt === expected.prompt && step.questionType === expected.questionType &&
      isDeepStrictEqual(JSON.parse(step.settingsJson ?? '{}'), expected.settings) && sameChoices(expected.choices, step.choices)
  })
  const reconciled = draftMatches && historyMatches && counts.forms.carried === 1 && ledger.total === inventory.rows &&
    [...Object.values(sourceCounts), ...columns].every(count => count.carried + count.reportedNotCarried === count.in)
  return {
    stage: 'receipt', flowId: review.flowId, jobId: job.id, revisionId: revision.id,
    replay, reconciled, draftMatches, historyMatches, counts, changes: reportedChanges(review),
  }
}
