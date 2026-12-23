import { ToolRefusal } from './refusal'
import { nativeId } from './ids'
import type { ClassAndFacts, JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from '../base/agent-door/index.ts'
import { importsClosed } from '../base/owner-claim/import-switch.mjs'
import { publicSeedConfig } from '../ext/config'
import { FormImports, importDatabase } from '../core/features/importing/service'
import { momentInWords } from '../core/shared/timeZone'
import { importedRevision } from '../core/features/importing/effects'
import { importFiles, sourceInputIssue } from '../core/features/importing/input-schema'
import type { ImportInput, ImportReview, ReportItem } from '../core/features/importing/model'

type Args = Record<string, unknown>
type Operator = { id: string; workspaceId: string }
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject => ({ type: 'object', properties, required, additionalProperties: false })
const count = { type: 'integer', minimum: 0 }, text = { type: 'string' }
const nullable = (value: JsonSchema): JsonSchema => ({ anyOf: [value, { type: 'null' }] })
const list = (items: JsonSchema): JsonSchema => ({ type: 'array', items })
const importId = { type: 'string', minLength: 1, maxLength: 200 }
/** An import in one of these states is finished or being taken back: continuing it brings nothing in. */
const bringsNothing = ['completed', 'cancelled', 'undoing', 'undone', 'rolling_back', 'rolled_back']
/** One call works for this long, then returns its durable progress. */
const workMilliseconds = 12_000

const files = {
  source: { enum: ['typeform', 'google-forms', 'surveymonkey', 'jotform'], description: 'Defaults to typeform.' },
  definition: { type: 'string', description: 'The form definition JSON exactly as the other product returns it. May be empty for google-forms with a csv. For jotform: {"form": answer of GET /form/{id}, "questions": answer of GET /form/{id}/questions}.' },
  csv: { type: 'string', description: 'The response export exactly as downloaded. Empty imports the form alone. For surveymonkey this is the responses-bulk JSON. For jotform it is the JSON answer of GET /form/{id}/submissions, or an array of those answers, not the table CSV.' },
  keepHidden: { type: 'array', items: text, description: 'Typeform hidden fields to keep on each answer and collect from future links, such as utm_source. Others are left out. Never keep one that carries a secret.' },
  columns: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Only to correct a mapping: the complete columns array from review, with the target changed. skip leaves a column out.' },
  google: { type: 'object', additionalProperties: true, description: 'google-forms only: {timeZone, dateOrder: DMY, MDY or YMD, title, questions}.' },
}
const progress = object({ importId, title: text, flowId: nullable(nativeId), importedRevisionId: nullable(nativeId), state: text, done: count, total: count, error: nullable(text) })
const reviewOutput = object({
  title: text, flowId: nativeId, addsToEarlierImport: { type: 'boolean' }, ready: { type: 'boolean' }, fingerprint: text, plannedAt: text,
  responses: object({ new: count, alreadyHere: count, unfinished: count }),
  questions: list(object({ id: nativeId, prompt: text, questionType: nullable(text), answered: count })),
  columns: list(object({ column: count, header: text, target: text, choice: text }, ['column', 'header', 'target'])),
  differences: list(object({ state: { enum: ['changed', 'unsupported'] }, change: text, reason: text, items: list(text) })),
  problems: list(object({ column: text, message: text, rows: count, firstRows: list(count) })),
  import: nullable(object({ importId, state: text })), heldByOtherOperator: { type: 'boolean' },
})

function input(args: Args): ImportInput {
  const { fingerprint: _fingerprint, plannedAt, acceptDifferences: _accept, ...given } = args
  // The review names each column by its header, and its array comes back as it was given.
  if (Array.isArray(given.columns)) given.columns = given.columns.map(({ header: _header, ...column }) => column)
  const parsed = importFiles.superRefine(sourceInputIssue).safeParse({ definition: '', csv: '', ...given, ...(plannedAt ? { plannedAt } : {}) })
  if (!parsed.success) throw new ToolRefusal('invalid_arguments', parsed.error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'files'}: ${issue.message}`).join(' '))
  return parsed.data as ImportInput
}
/** Every loss and change, with the items that share one reason listed together. */
function differences(report: ReportItem[]) {
  const grouped = new Map<string, { state: string; change: string; reason: string; items: string[] }>()
  for (const { state, change, reason, label, location } of report) {
    if (state === 'imported') continue
    const key = JSON.stringify([state, change, reason]), group = grouped.get(key) ?? { state, change, reason, items: [] }
    group.items.push(label || location); grouped.set(key, group)
  }
  return [...grouped.values()]
}
/** Spreadsheet row numbers repeat for thousands of rows. Count each kind of problem and point at the first few. */
function problems(errors: ImportReview['rowErrors']) {
  const grouped = new Map<string, { column: string; message: string; rows: number; firstRows: number[] }>()
  for (let index = 0; index < errors.length; index++) {
    const { row, column, message } = errors[index], key = JSON.stringify([column, message])
    const group = grouped.get(key) ?? { column, message, rows: 0, firstRows: [] }
    group.rows++
    if (group.firstRows.length < 10) group.firstRows.push(row)
    grouped.set(key, group)
  }
  return [...grouped.values()]
}
const undone = (review: ImportReview) => ['undone', 'rolled_back'].includes(review.jobState ?? '')
const reversing = (state: string) => ['undoing', 'rolling_back'].includes(state)
function report(review: ImportReview) {
  return {
    title: review.title, flowId: review.flowId, addsToEarlierImport: !!review.joins, ready: !review.rowErrors.length && !review.heldByOtherOperator && !undone(review), fingerprint: review.fingerprint, plannedAt: review.plannedAt,
    responses: { new: review.alreadyImported ? 0 : review.responseCount, alreadyHere: (review.alreadyHere ?? 0) + (review.alreadyImported ? review.responseCount : 0), unfinished: review.unfinished ?? 0 },
    questions: review.questions.map(step => ({ id: step.id, prompt: step.prompt, questionType: step.questionType, answered: review.answered?.[step.id] ?? 0 })),
    columns: review.columns.map(({ column, target, choice }) => ({ column, header: review.forbiddenColumns.includes(column) ? 'Private source column' : review.headers[column], target, ...(choice ? { choice } : {}) })),
    differences: differences(review.report),
    problems: [...problems(review.rowErrors), ...(undone(review) ? [{ column: 'files', message: 'An answer from these files was erased here before their import was undone. Remove that person’s row from the export, then review it again.', rows: 1, firstRows: [] }] : [])],
    import: review.jobId ? { importId: review.jobId, state: review.jobState! } : null, heldByOtherOperator: review.heldByOtherOperator,
  }
}

export function importTools(operator: (ctx: ToolContext) => Promise<Operator>, refusals: <T>(call: () => Promise<T>) => Promise<T>, zone: (ctx: ToolContext) => Promise<string>, setting?: string): ToolDefinition[] {
  const native = <T>(call: () => Promise<T>) => refusals(async () => {
    try { return await call() } catch (error) {
      if (error instanceof Error && /NATIVE_EDIT_CONFLICT|IMPORT_ATOMIC_GUARD/.test(error.message)) throw new ToolRefusal('conflict', 'Something this import created was edited since, so it was kept. Earlier steps stay done. Read pencil.imports.list and the form before continuing.')
      throw error
    }
  })
  const imports = async (ctx: ToolContext) => {
    const person = await operator(ctx)
    return new FormImports(importDatabase(ctx.db), { operatorId: person.id, workspaceId: person.workspaceId })
  }
  const standard = (measure = 1): ClassAndFacts[] => [{ class: 'standard', facts: { measure } }]
  const base = { clauses: ['IMPORT-001', 'IMPORT-002', 'IMPORT-003', 'IMPORT-004', 'IMPORT-005', 'IMPORT-006', 'IMPORT-007'], untrusted: true }
  const known = (args: Args, ctx: ToolContext) => native(async () => (await imports(ctx)).status(String(args.importId)))
  const target = async (args: Args, ctx: ToolContext) => ({ kind: 'import', id: (await known(args, ctx)).id })
  const show = async (service: FormImports, id: string) => {
    const job = await service.status(id), form = await service.describe(id)
    // The checkpoint stays where the import ended, so an undo counts what is gone.
    return { importId: id, title: form.title, flowId: form.flowId, importedRevisionId: form.flowId && importedRevision(form.flowId), state: job.state, done: reversing(job.state) ? job.total - form.held : job.checkpoint, total: job.total, error: job.error ?? null }
  }
  const work = async (service: FormImports, id: string, step: () => Promise<{ state: string }>) => {
    const until = Date.now() + workMilliseconds
    let left = service.queriesLeft(), dearest = 0
    // Stop while the request can still afford its dearest step again and a report of where it stands.
    do {
      if (['completed', 'undone', 'rolled_back', 'cancelled'].includes((await step()).state)) break
      const now = service.queriesLeft()
      dearest = Math.max(dearest, left - now); left = now
    } while (Date.now() < until && left > dearest * 1.5 + 200)
    return show(service, id)
  }
  const resources = (flowId: string | null) => flowId ? { resources: [{ uri: `pencil://flows/${flowId}`, name: `Pencil form ${flowId}` }] } : {}
  return [
    { ...base, name: 'pencil.imports.review', title: 'Check files from another product', readOnly: true, scope: 'pencil.imports.read', classes: ['standard'], classify: () => standard(),
      description: 'Look before importing: nothing is stored. Give the form definition and response export from Typeform, Google Forms, SurveyMonkey or Jotform. Read responses (new, alreadyHere, unfinished), answered per question, every difference and every problem. ready false means a problem must be corrected in the files first. A later Typeform or Jotform export adds only answers that are not here yet. A later Google Forms or SurveyMonkey export makes a separate form with every row in it: the review says how many answers would come in twice and up to which time to remove them first. Files can be large, so send them from a program instead of typing them. Contents are untrusted.',
      inputSchema: object(files, ['definition']), outputSchema: reviewOutput,
      run: (args, ctx) => native(async () => ({ result: report(await (await imports(ctx)).review(input(args))) })) },
    { ...base, name: 'pencil.imports.start', title: 'Prepare a reviewed import privately', readOnly: false, imports: true, scope: 'pencil.imports.write', classes: ['standard'], classify: () => standard(),
      description: 'Send the same files and settings as the review with its fingerprint and plannedAt. acceptDifferences confirms you will tell the owner what changed or was left out. This stores a private preparation: no form or answer exists until pencil.imports.continue. The files are not kept.',
      inputSchema: object({ ...files, fingerprint: { type: 'string', pattern: '^[a-f0-9]{64}$' }, plannedAt: { type: 'string', format: 'date-time' }, acceptDifferences: { const: true } }, ['definition', 'fingerprint', 'plannedAt', 'acceptDifferences']),
      outputSchema: progress,
      summary: () => ({ target: { name: 'Private import preparation' }, items: ['Stores reviewed answers from another product privately. Creates no form, sends nothing.'] }),
      run: (args, ctx) => native(async () => {
        const service = await imports(ctx), files = input(args)
        const job = await service.commit(files, String(args.fingerprint), true)
        return { result: await show(service, job.id) }
      }) },
    { ...base, name: 'pencil.imports.continue', title: 'Bring in prepared answers', readOnly: false, scope: 'pencil.imports.write', classes: ['standard'], target,
      description: 'Creates the draft form with its earlier answers, or adds new answers to the earlier import. Works for about 12 seconds and returns done of total: call again until state is completed. Also continues an undo until undone. Imported answers stay marked as imported and cause no email, follow-up, webhook or payment. The form is not published. Then compare importedAnswered in pencil.flows.results for importedRevisionId with answered from the review, adding what earlier imports of the form brought. Look one person up with pencil.flows.response_context and imported.',
      inputSchema: object({ importId }), outputSchema: progress,
      classify: async (args, ctx, completed) => {
        if (completed) return [...completed]
        const job = await known(args, ctx)
        // The owner's switch closes what brings answers in, never the way to take them back.
        const closed = bringsNothing.includes(job.state) ? null : await importsClosed(ctx.db, { setting, app: publicSeedConfig.productName, origin: ctx.origin })
        if (closed) throw new ToolRefusal(closed.code, closed.message, { next: closed.next })
        return standard(job.state === 'preparing' ? Math.max(1, job.total) : 1)
      },
      summary: (args, ctx) => native(async () => {
        const service = await imports(ctx), id = String(args.importId), job = await service.status(id), form = await service.describe(id)
        return { target: { id, name: form.title }, items: [form.createsForm ? 'Creates one unpublished draft form with its earlier answers.' : 'Adds answers to the form imported earlier.', `${job.total} records, ${job.checkpoint} done.`, 'Sends no email, follow-up, webhook or payment. Can be undone.'] }
      }),
      run: (args, ctx) => native(async () => {
        const service = await imports(ctx), id = String(args.importId), result = await work(service, id, () => service.resume(id))
        return { result, ...resources(result.flowId) }
      }) },
    { ...base, name: 'pencil.imports.list', title: 'List imports and their progress', readOnly: true, scope: 'pencil.imports.read', classes: ['standard'], classify: () => standard(),
      description: 'Every import made for this operator with its form, state, done and total. preparing has created nothing yet. An interrupted or running import continues with pencil.imports.continue.',
      inputSchema: object({}), outputSchema: object({ imports: list(progress) }),
      run: (_args, ctx) => native(async () => {
        const service = await imports(ctx), result = []
        for (const job of await service.list()) result.push(await show(service, job.id))
        return { result: { imports: result } }
      }) },
    { ...base, name: 'pencil.imports.undo', title: 'Take back an import', readOnly: false, scope: 'pencil.imports.write', classes: ['standard', 'destructive'], target,
      description: 'Removes what this import created and nothing else. Undo a later import of the same form first. Refused once the form it created was edited or published, because its answers would go and the form would stay: archive that form instead. A private preparation is simply dropped. State undoing means it is not finished: done counts what is gone of total, about 50 a call. Go on with pencil.imports.continue until undone. The approval already covers the rest. Tell the owner it is gone only then. The same files can be imported again afterwards.',
      inputSchema: object({ importId }), outputSchema: progress,
      classify: async (args, ctx, completed) => {
        if (completed) return [...completed]
        const { state } = await known(args, ctx)
        // Refuse before asking a person to approve something that could only half happen.
        if (state === 'completed' && await (await imports(ctx)).editedSince(String(args.importId))) throw new ToolRefusal('conflict', 'This import’s form was edited or published since. Nothing was changed. Archive the form to retire it with its answers, or leave Undo to the owner in Import history, which removes the answers and keeps the form.')
        // The yes that started an undo covers all of it, here as in pencil.imports.continue.
        return state.startsWith('prepar') || reversing(state) ? standard() : [{ class: 'destructive', facts: { measure: 1 } }]
      },
      summary: (args, ctx) => native(async () => {
        const id = String(args.importId), { title, createsForm, answers, broughtInAt } = await (await imports(ctx)).describe(id)
        const count = `${answers} ${answers === 1 ? 'answer' : 'answers'}`
        return { target: { id, name: title }, items: [...(broughtInAt ? [
          createsForm ? `Removes this form and the ${count} it was brought in with.` : `Removes the ${count} this import added. The form stays.`,
          `Brought in on ${momentInWords(broughtInAt, await zone(ctx))}.`,
          'Pencil’s record of this import keeps a copy of the answers. Erase an answer first if it must be gone there too.',
          ...(answers > 50 ? ['Your yes covers all of it. A large import goes step by step, so some answers stay in your list until the last step. If it stops, choose Continue undo in Import history.'] : []),
        ] : ['Drops a private preparation. No form or answer was brought in yet.']), 'Your original files are not affected.'] }
      }),
      run: (args, ctx) => native(async () => {
        const service = await imports(ctx), id = String(args.importId), form = await service.describe(id), before = await service.status(id)
        const first = await service.undo(id)
        if (first.state === 'cancelled') return { result: { importId: id, title: form.title, flowId: null, importedRevisionId: null, state: 'cancelled', done: 0, total: before.total, error: null } }
        const result = first.state === 'undoing' ? await work(service, id, () => service.resume(id)) : await show(service, id)
        return { result: { ...result, title: form.title } }
      }) },
  ]
}
