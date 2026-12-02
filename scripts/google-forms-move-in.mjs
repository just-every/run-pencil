import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { request } from '@playwright/test'

const imports = '/api/app/imports'
const flows = '/api/app/flows'
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n')
class MoveInError extends Error {}

async function readSource(path) {
  const bytes = await readFile(path)
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new MoveInError('A file is not valid UTF-8. Export it again without replacing any characters.')
  }
}

function selectColumns(review, overrides) {
  const knownColumns = new Map(review.columns.map(column => [String(column.column), column]))
  const questionIds = new Map(review.questions.map(question => [question.sourceId, question.id]))
  for (const [column, sourceId] of Object.entries(overrides)) {
    if (!knownColumns.has(column) || review.forbiddenColumns.includes(Number(column))) {
      throw new MoveInError(`Column ${column} is unavailable for mapping.`)
    }
    const target = ['skip', 'submittedAt'].includes(sourceId) ? sourceId : questionIds.get(sourceId)
    if (!target) throw new MoveInError(`The source question selected for column ${column} is unavailable.`)
    knownColumns.set(column, { column: Number(column), target })
  }
  return [...knownColumns.values()]
}

function reviewReceipt(review) {
  const { rows, columns } = review.google.inventory
  const mapping = new Map(review.columns.map(({ column, target }) => [column, target]))
  return {
    flowId: review.flowId,
    jobId: review.jobId,
    fingerprint: review.fingerprint,
    plannedAt: review.plannedAt,
    rows: { in: rows, planned: review.responseCount, blocked: rows - review.responseCount },
    columns: columns.map(({ column, nonblank, omittedReason }) => ({
      column, in: nonblank, target: mapping.get(column), ...(omittedReason ? { omittedReason } : {}),
    })),
    changes: review.report.filter(item => item.state !== 'imported' && !item.location.startsWith('/csv/columns/'))
      .map(({ location, state, sourceType, reason }) => ({ location, state, sourceType, reason })),
    errors: review.rowErrors.map(({ row, message }) => ({ row, message })),
  }
}

async function reconcile(call, review, job, draft, replay) {
  const path = `${flows}/${review.flowId}`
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
  const counts = {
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
  const reconciled = counts.forms.carried === 1 && ledger.total === inventory.rows &&
    current.length === expectedCurrent.length && expectedCurrent.every(question => current.some(step => step.id === question.id)) &&
    history.length === review.questions.length && review.questions.every(question => historyById.get(question.id)?.choices.length === question.choices.length) &&
    columns.every(column => column.carried + column.reportedNotCarried === column.in)
  return { stage: 'receipt', flowId: review.flowId, jobId: job.id, revisionId: revision.id, replay, reconciled, counts }
}

export async function moveGoogleForms(client, {
  origin, definition = '', csv = '', google = {}, columns = {}, plannedAt, approval, report = emit,
}) {
  const start = performance.now()
  const call = async (path, data) => {
    const method = data === undefined ? 'GET' : 'POST'
    const response = await client.fetch(path, { method, data, headers: { Origin: origin }, maxRedirects: 0, timeout: 30_000 })
    try {
      if (!response.ok()) throw new MoveInError(`${method} ${path.split('?')[0]} returned HTTP ${response.status()}.`)
      return await response.json()
    } finally {
      await response.dispose()
    }
  }
  try {
    const input = { source: 'google-forms', definition, csv, google, plannedAt }
    let review = await call(`${imports}/review`, input)
    if (review.heldByOtherOperator) throw new MoveInError('Only the operator who started this import can view or resume its job.')
    const draftPath = `${flows}/${review.flowId}/draft`
    const draft = review.alreadyImported ? await call(draftPath) : undefined
    const mapping = selectColumns(review, columns)
    if (draft || Object.keys(columns).length > 0) {
      input.plannedAt = draft?.flow.createdAt ?? review.plannedAt
      review = await call(`${imports}/review`, { ...input, columns: mapping })
    }
    report({ stage: 'review', ...reviewReceipt(review) })
    if (review.rowErrors.length || review.responseCount !== review.google.inventory.rows) {
      throw new MoveInError('The export has blocked rows. Resolve the reported issues before applying. No new records were written.')
    }
    if (draft) {
      const job = await call(`${imports}/${review.jobId}`)
      if (job.fingerprint !== review.fingerprint) {
        throw new MoveInError('These files already have a completed job with a different mapping. The original import remains in place.')
      }
      const receipt = await reconcile(call, review, job, draft, true)
      report(receipt)
      if (!receipt.reconciled) throw new MoveInError('The existing import differs from its reviewed counts.')
      return receipt
    }
    if (!approval) return review
    if (approval !== review.fingerprint) throw new MoveInError('Approval does not match this review. No new records were written.')
    let job = review.jobId && review.jobState !== 'preparation-interrupted'
      ? await call(`${imports}/${review.jobId}`)
      : await call(`${imports}/commit`, { ...input, columns: review.columns, plannedAt: review.plannedAt, fingerprint: approval, acknowledged: true })
    if ((job.fingerprint ?? job.expectedFingerprint) !== approval) throw new MoveInError('The existing job belongs to a different review.')
    report({ stage: 'job', jobId: job.id, state: job.state, completed: job.checkpoint, total: job.total })
    while (job.state !== 'completed') {
      if (performance.now() - start > 240_000 || !['preparing', 'applying', 'queued'].includes(job.state) || job.error) {
        throw new MoveInError('The import did not complete. Inspect the reported job in Import history before continuing.')
      }
      const next = await call(`${imports}/${job.id}/resume`, {})
      if (next.id !== job.id || next.checkpoint < job.checkpoint || (next.fingerprint ?? next.expectedFingerprint) !== approval) {
        throw new MoveInError('The import returned inconsistent progress. Inspect the reported job before continuing.')
      }
      job = next
      report({ stage: 'job', jobId: job.id, state: job.state, completed: job.checkpoint, total: job.total })
    }
    const receipt = await reconcile(call, review, job, await call(draftPath), false)
    report(receipt)
    if (!receipt.reconciled) throw new MoveInError('The completed import differs from its reviewed counts.')
    return receipt
  } finally {
    report({ stage: 'elapsed', seconds: Math.round(performance.now() - start) / 1000 })
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    base: { type: 'string' },
    'storage-state': { type: 'string' },
    definition: { type: 'string' },
    responses: { type: 'string' },
    'time-zone': { type: 'string' },
    'date-order': { type: 'string' },
    title: { type: 'string' },
    mapping: { type: 'string' },
    'planned-at': { type: 'string' },
    approve: { type: 'string' },
  } })
  if (!values.base || !values['storage-state'] || (!values.definition && !values.responses) ||
      (values.responses && !values['time-zone']) || (values.approve && (!values['planned-at'] || !/^[a-f0-9]{64}$/.test(values.approve)))) {
    throw new MoveInError('Supply --base, --storage-state and --definition or --responses. CSV needs --time-zone. To apply, supply --approve and --planned-at from the dry run.')
  }
  const base = new URL(values.base)
  if (base.href !== base.origin + '/' || (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)))) {
    throw new MoveInError('Use the HTTPS Pencil origin or a loopback HTTP origin.')
  }
  const definition = values.definition ? await readSource(values.definition) : ''
  const csv = values.responses ? await readSource(values.responses) : ''
  if ((values.responses && !csv.trim()) || (values.definition && !definition.trim())) {
    throw new MoveInError('A named source file is empty. Provide the exported file.')
  }
  const mapping = values.mapping ? JSON.parse(await readSource(values.mapping)) : {}
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping) || Object.keys(mapping).some(key => !['columns', 'questions'].includes(key)) ||
      (mapping.columns !== undefined && (!mapping.columns || typeof mapping.columns !== 'object' || Array.isArray(mapping.columns) ||
        Object.entries(mapping.columns).some(([key, value]) => !/^\d+$/.test(key) || typeof value !== 'string')))) {
    throw new MoveInError('Mapping must contain only a questions list and/or a columns object keyed by zero-based column number.')
  }
  const client = await request.newContext({ baseURL: base.origin, storageState: values['storage-state'] })
  try {
    await moveGoogleForms(client, {
      origin: base.origin, definition, csv, columns: mapping.columns,
      google: { timeZone: values['time-zone'], dateOrder: values['date-order'], title: values.title, questions: mapping.questions },
      approval: values.approve, plannedAt: values['planned-at'],
    })
  } finally {
    await client.dispose()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    emit({ stage: 'failed', message: error instanceof MoveInError ? error.message : 'Move-in failed. Check the input files, native session and Pencil availability.' })
    process.exitCode = 1
  }
}
