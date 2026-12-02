import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { request } from '@playwright/test'

class MoveInError extends Error {}

const emit = (stage, details) => process.stdout.write(JSON.stringify({ stage, ...details }) + '\n')
const importPath = '/api/app/imports'
const workspacePath = `${importPath}/typeform/workspace`

async function readSource(path) {
  const bytes = await readFile(path)
  try {
    // Keep a CSV BOM as part of the original file digest on replay.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch { throw new MoveInError('A source file contains invalid UTF-8. Convert the original file losslessly before importing.') }
}

async function readResponses(path) {
  if (!path) return ''
  const csv = await readSource(path)
  if (!csv.trim()) throw new MoveInError('The named response file has no CSV header. Supply the export or explicitly confirm zero responses.')
  return csv
}

async function moveIn() {
  const { values } = parseArgs({ options: {
    base: { type: 'string' },
    'storage-state': { type: 'string' },
    definition: { type: 'string', multiple: true, default: [] },
    responses: { type: 'string', multiple: true, default: [] },
    columns: { type: 'string', multiple: true, default: [] },
    workspace: { type: 'string' },
    inventory: { type: 'string' },
    'active-owner': { type: 'string', multiple: true, default: [] },
    apply: { type: 'boolean', default: false },
  } })
  if (!values.base || !values['storage-state'] || !values.definition.length && !values.workspace ||
      values.responses.length > values.definition.length || values.columns.length > values.definition.length ||
      values['active-owner'].length && !values.workspace || values.inventory && !values.definition.length) {
    throw new MoveInError('Supply --base, --storage-state and at least one --definition or --workspace. Pair --responses and --columns by definition order.')
  }
  if (values.inventory && values.responses.length !== values.definition.length) {
    throw new MoveInError('Pair every inventory definition with --responses. Pass an empty string to confirm that a form has no historical responses.')
  }
  const base = new URL(values.base)
  if (base.href !== base.origin + '/' || base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) {
    throw new MoveInError('Supply the HTTPS Pencil origin or a local HTTP origin.')
  }
  const files = await Promise.all(values.definition.map(async (file, index) => ({
    source: 'typeform',
    definition: await readSource(file),
    csv: await readResponses(values.responses[index]),
    ...(values.columns[index] ? { columns: JSON.parse(await readSource(values.columns[index])) } : {}),
  })))
  const roster = values.workspace && {
    workspace: await readSource(values.workspace),
    activeOwners: values['active-owner'].map(row => {
      if (!/^\d+$/.test(row)) throw new MoveInError('Each --active-owner must be a 1-based members array position.')
      return Number(row)
    }),
  }
  const inventory = values.inventory ? JSON.parse(await readSource(values.inventory)) : undefined
  const client = await request.newContext({ baseURL: base.origin, storageState: values['storage-state'] })
  try { await moveTypeform(client, { files, roster, inventory, apply: values.apply, origin: base.origin }) }
  finally { await client.dispose() }
}

function reconcileInventory(inventory, files) {
  const formId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)
  if (!Array.isArray(inventory?.items) || inventory.page_count !== 1 ||
      inventory.total_items !== inventory.items.length || !inventory.items.every(item => formId(item?.id))) {
    throw new MoveInError('Supply the complete Typeform Retrieve forms inventory as one page.')
  }
  const source = new Set(inventory.items.map(item => item.id))
  if (source.size !== inventory.total_items) throw new MoveInError('Typeform inventory repeats a form ID.')
  const supplied = files.map(file => JSON.parse(file.definition).id)
  if (!supplied.every(formId)) throw new MoveInError('A Typeform definition is missing its form ID.')
  const selected = new Set(supplied)
  const missing = [...source].filter(id => !selected.has(id))
  const extra = [...selected].filter(id => !source.has(id))
  const duplicates = selected.size !== supplied.length
  emit('inventory', { input: source.size, supplied: selected.size, missing, extra, duplicates })
  if (missing.length || extra.length || duplicates) throw new MoveInError('The definition files differ from the Typeform inventory. No files were applied.')
}

export async function moveTypeform(client, { files, roster, inventory, apply, origin }) {
  const call = async (path, data) => {
    const method = data === undefined ? 'GET' : 'POST'
    const response = await client.fetch(new URL(path, origin).href, { method, data, headers: { Origin: origin }, maxRedirects: 0, timeout: 30_000 })
    try {
      if (!response.ok()) throw new MoveInError(`${method} ${path} returned HTTP ${response.status()}.`)
      return await response.json()
    } finally { await response.dispose() }
  }
  const started = performance.now()
  try {
    if (inventory !== undefined) reconcileInventory(inventory, files)
    if (roster && files.length) {
      const workspace = JSON.parse(roster.workspace)
      if (inventory && workspace.forms?.count !== undefined && workspace.forms.count !== inventory.total_items) {
        throw new MoveInError('The form inventory count differs from the source workspace. Check the complete export before applying.')
      }
      for (const file of files) {
        const href = JSON.parse(file.definition).workspace?.href
        const link = typeof href === 'string' && URL.canParse(href) ? new URL(href) : null
        if (!link || link.protocol !== 'https:' || !/^api(?:\.eu)?\.typeform\.com$/.test(link.hostname) ||
            typeof workspace.id !== 'string' || link.pathname !== `/workspaces/${workspace.id}`) {
          throw new MoveInError('A definition does not identify the workspace in the supplied roster. Check the source files before applying.')
        }
      }
    }
    const reviews = []
    for (const [index, file] of files.entries()) {
      let review = await call(`${importPath}/review`, file)
      const originalTime = review.typeform.originalPlannedAt
      if (originalTime && originalTime !== review.plannedAt &&
          (review.typeform.replayMapping === 'unverified' || review.jobState === 'preparation-interrupted')) {
        review = await call(`${importPath}/review`, { ...file, plannedAt: originalTime })
      }
      reviews.push(review)
      emit('form-review', {
        file: index + 1, flowId: review.flowId, alreadyImported: review.alreadyImported, receipt: review.typeform,
        differences: review.report.filter(item => item.state !== 'imported' && !item.location.startsWith('/csv/columns/'))
          .map(({ location, state, reason }) => ({ location, state, reason: reason.replace(/https?:\/\/\S+/g, '[external link]') })),
        errors: review.rowErrors,
        questions: review.questions.map(({ id, sourceId, choices }) => ({ id, sourceId, choices: choices.map(choice => ({ id: choice.id, sourceId: choice.sourceId })) })),
        mapping: review.columns,
      })
    }
    const rosterReview = roster ? await call(`${workspacePath}/review`, roster) : null
    if (rosterReview) emit('roster-review', rosterReview)
    if (reviews.some(review => review.heldByOtherOperator && !review.alreadyImported)) throw new MoveInError('The creating operator must resume an unfinished import before this move can proceed.')
    if (reviews.some(review => review.rowErrors.length)) throw new MoveInError('A Typeform response needs correction. No files were applied.')
    if (!apply) return
    if (reviews.some(review => (review.jobId || review.alreadyImported) && review.typeform.replayMapping !== 'matched')) {
      throw new MoveInError('The supplied mapping could not be matched to the existing import. Check the original mapping and import history.')
    }
    // Every file's review succeeds before any apply. Each file has its own
    // durable checkpoint; rerunning resumes a job left by a lost connection.
    for (const [index, review] of reviews.entries()) {
      const { flowId } = review
      let job
      if (!review.alreadyImported) {
        job = review.jobId && review.jobState !== 'preparation-interrupted'
          ? await call(`${importPath}/${review.jobId}`)
          : await call(`${importPath}/commit`, {
            ...files[index], columns: review.columns, plannedAt: review.plannedAt,
            fingerprint: review.fingerprint, acknowledged: true,
          })
        while (job.state !== 'completed') {
          if (!['preparing', 'prepared', 'applying'].includes(job.state)) throw new MoveInError(`Import ${job.id} reached ${job.state}. Inspect import history.`)
          const next = await call(`${importPath}/${job.id}/resume`, {})
          if (next.id === job.id && next.state === job.state && next.checkpoint === job.checkpoint) throw new MoveInError(`Import ${job.id} did not advance. Inspect import history.`)
          job = next
        }
      }
      const ledger = await call(`/api/app/flows/${flowId}/ledger?source=imported`)
      emit('form-reconciled', { flowId, jobId: job?.id ?? review.jobId, input: review.typeform.responses.input, carried: ledger.total, replay: review.alreadyImported })
      if (!review.alreadyImported && ledger.total !== review.typeform.responses.ready) throw new MoveInError(`Import ${job.id} completed with a different ledger count than reviewed.`)
      if (review.alreadyImported && ledger.total !== review.typeform.responses.ready) throw new MoveInError(`Imported ledger ${flowId} has changed since the source export. Existing records were preserved.`)
    }
    if (rosterReview) {
      const result = await call(`${workspacePath}/commit`, { ...roster, fingerprint: rosterReview.fingerprint, acknowledged: true })
      const operators = new Set((await call('/api/app/operators')).map(operator => operator.id))
      const carried = result.rows.filter(row => row.operatorId && operators.has(row.operatorId)).length
      emit('roster-reconciled', { ...result, carried })
      if (carried !== result.counts.added + result.counts.existing) throw new MoveInError('The operator list differs from the roster receipt.')
    }
  } finally {
    emit('elapsed', { seconds: Math.round(performance.now() - started) / 1000 })
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) try { await moveIn() } catch (error) {
  // Fetch and JSON errors can embed request headers or source values.
  emit('failed', { message: error instanceof MoveInError ? error.message : 'The move-in could not complete. Check the inputs and local service.' })
  process.exitCode = 1
}
