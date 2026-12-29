import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import { FlowRepository } from '../../src/core/features/flows/repository'
import { deviceReport } from '../../src/core/features/reporting/devices'
import { exportPart, startExport } from '../../src/core/features/reporting/export'
import { validateSavedAnswers } from '../../src/core/features/resuming/answers'
import { createDatabase } from '../../src/core/platform/db/repository'
import { csvRows } from '../e2e/export-helpers'
import { fixtureExport } from '../helpers/report-download'
import { foundationFixture } from './foundation-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

async function spreadsheet(flow: { workspaceId: string; flowId: string }, format: 'csv' | 'xlsx') {
  const identity = { ...flow, sessionId: 'synthetic-export-session' }
  const start = await startExport(env.DB, env.SESSION_SECRET, identity, {}, format)
  const chunks: ArrayBuffer[] = []
  let token: string | undefined = start.token
  while (token) {
    const part = await exportPart(env.DB, env.SESSION_SECRET, identity, token, new AbortController().signal)
    chunks.push(await new Response(part.stream).arrayBuffer())
    token = part.nextToken
  }
  const file = new Blob(chunks)
  if (format === 'csv') return [csvRows(await file.text())]
  const reader = (env as unknown as { EXPORT_READER_ORIGIN: string }).EXPORT_READER_ORIGIN
  const result = await fetch(reader + '/xlsx', { method: 'POST', body: await file.arrayBuffer() })
  expect(result.status).toBe(200)
  const workbook = await result.json<{ sheets: { rows: (string | number | null)[][] }[] }>()
  return workbook.sheets.map(sheet => sheet.rows.map(row => row.map(cell => String(cell ?? ''))))
}

contract(['FLOW-005', 'FLOW-009', 'RESP-004', 'RESP-012', 'RSLT-003', 'RSLT-004', 'RSLT-005', 'LEDG-003', 'LEDG-004', 'LEDG-005'],
  'a studio can reconcile branching requests across a revised choice, a return, a retry and a marked test', async () => {
    const f = await foundationFixture('studio-requests')
    const { flows, reporting, responses, traffic } = f.services
    const { workspaceId, flowId } = f.flow
    await f.add({ kind: 'question', questionType: 'single_choice', prompt: 'Project type', required: true,
      choices: [{ value: 'print', label: 'Poster' }, { value: 'web', label: 'Website' }] })
    for (const prompt of ['Print size', 'Page count', 'Project reference']) {
      await f.add({ kind: 'question', questionType: 'short_text', prompt, required: true })
    }
    await f.add({ kind: 'completion', questionType: null, prompt: 'Request received' })
    const draft = await f.draft()
    const [route, size, pages, reference] = draft.steps
    const [print, web] = draft.choices
    await flows.updateBuilderDraft({ ...f.flow, stepId: size.id, prompt: size.prompt, required: true,
      expectedVersion: draft.flow.draftVersion, nextStepId: reference.id })
    await flows.replaceDraftBranchRules({ ...f.flow, expectedVersion: (await f.draft()).flow.draftVersion, rules: [
      { sourceStepId: route.id, predicateKind: 'equals', expectedValue: web.id, position: 0, destinationStepId: pages.id },
    ] })
    for (const [choice, detail] of [[print, size], [web, pages]] as const) {
      const preview = await flows.previewDraft({ ...f.flow, answers: { [route.id]: choice.id } })
      expect(preview.screens[0].nextStepId).toBe(detail.id)
    }
    await f.publish()
    const visit = async () => {
      const { revision } = await flows.getPublicFlow(f.slug)
      await traffic.view({ slug: f.slug, revisionId: revision.id, source: 'direct' })
      const session = await f.start()
      await f.mature(session.sessionId)
      return session
    }
    const returning = await visit()
    const abandoned = await visit()
    const first = await visit()
    // As in the classic pages journey, retain a valid prefix offline, without requesting delivery.
    const graph = await new FlowRepository(createDatabase(env.DB), env.DB).getRevisionGraph(returning.revisionId)
    const saved = validateSavedAnswers(graph, null, reference.id, [
      { stepId: route.id, value: print.id }, { stepId: size.id, value: 'A1 landscape' },
    ])
    expect((await reporting.ledger(workspaceId, flowId, {})).total).toBe(0)
    const printAnswers = (name: string) => [{ stepId: route.id, value: print.id }, { stepId: size.id, value: 'A3' }, { stepId: reference.id, value: name }]
    const early = await f.final(first, printAnswers('Folio'))
    const exported = () => fixtureExport(env.DB, workspaceId, flowId, {})
    expect((await exported()).responses.map(row => row.id)).toEqual([early.responseId])

    await flows.updateBuilderDraft({ ...f.flow, expectedVersion: (await f.draft()).flow.draftVersion,
      stepId: route.id, prompt: 'Which brief?', required: true, choices: [{ ...print, label: 'Art print', value: 'art' }, web] })
    const added = await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Delivery month', required: true })
    if (added.kind !== 'created') throw new Error('The delivery question was not added.')
    // An unconnected question cannot replace the live form. Fix its path and publish the same draft.
    await expect(f.publish()).rejects.toMatchObject({ details: expect.arrayContaining([expect.objectContaining({ stepId: added.step.id })]) })
    expect((await flows.getPublicFlow(f.slug)).revision.id).toBe(returning.revisionId)
    await flows.updateBuilderDraft({ ...f.flow, expectedVersion: (await f.draft()).flow.draftVersion,
      stepId: reference.id, prompt: reference.prompt, required: true, nextStepId: added.step.id })
    await f.publish()
    const current = await visit()
    expect(current.revisionId).not.toBe(returning.revisionId)
    await traffic.resumedView(returning.sessionId, flowId, returning.revisionId)
    // Back changed the route. Even a stale value on the earlier branch must stay out of the response.
    const rerouted = [{ stepId: route.id, value: web.id }, saved[1], { stepId: reference.id, value: 'Harbour' }]
    await expect(f.final(returning, rerouted)).rejects.toThrow(/Page count/)
    const changed = [...rerouted, { stepId: pages.id, value: '4' }]
    const late = await f.final(returning, changed)
    expect(await f.final(returning, changed)).toMatchObject({ responseId: late.responseId, completionStepId: late.completionStepId })
    const revised = (name: string) => [...printAnswers(name), { stepId: added.step.id, value: 'August' }]
    await expect(f.final(current, printAnswers('Dawn'))).rejects.toThrow(/Delivery month/)
    const latest = await f.final(current, revised('Dawn'))
    const test = await responses.recordTestResponse({ ...f.flow, operatorId: f.operatorId, revisionId: current.revisionId, answers: revised('Trial') })

    const expected = [early.responseId, late.responseId, latest.responseId, test.responseId].sort()
    const stored = (await env.DB.prepare(`SELECT r.id, v.number AS revision, r.is_test AS test
      FROM responses r JOIN flow_revisions v ON v.id=r.revision_id
      WHERE r.flow_id=? AND r.state='released' ORDER BY r.id`).bind(flowId).all<{ id: string; revision: number; test: number }>()).results
    expect(stored.map(row => row.id)).toEqual(expected)
    expect(stored.filter(row => row.test).map(row => row.id)).toEqual([test.responseId])
    const ledger = await reporting.ledger(workspaceId, flowId, {})
    expect(ledger.responses.map(row => row.id).sort()).toEqual(expected)
    expect(ledger.responses.find(row => row.id === late.responseId)).toMatchObject({ revisionNumber: 1, omittedQuestions: [{ stepId: size.id }] })
    const comparison = await reporting.compareRevisions(workspaceId, flowId)
    expect(comparison.questions.find(item => item.id === added.step.id)).toMatchObject({ answered: 2, eligibleResponses: 2 })
    expect(comparison.questions.find(item => item.id === pages.id)).toMatchObject({ answered: 1, eligibleResponses: 4 })
    const json = await exported()
    expect(JSON.stringify(json)).not.toContain('A1 landscape')
    expect(json.responses.filter(row => row.test).map(row => row.id)).toEqual([test.responseId])
    const summary = (filter = {}) => flows.getFlowResults(workspaceId, flowId, undefined, filter, true)
    const totals = { completedResponses: 4, testResponses: 1, liveCompletedResponses: 3, starts: 4, rateNumerator: 3, rateDenominator: 5, rateBasis: 'views' }
    expect(await summary()).toMatchObject(totals)
    const anyValue = { answerStepId: route.id }
    expect(await summary(anyValue)).toMatchObject(totals)
    expect(await deviceReport(env.DB, workspaceId, flowId, anyValue)).toMatchObject({ basis: 'sessions', total: 4 })
    const onlyPrint = { ...anyValue, answerValue: print.id }
    expect(await summary(onlyPrint)).toMatchObject({ completedResponses: 3, starts: 2, rateNumerator: 2, rateDenominator: 2, rateBasis: 'responses' })
    expect((await fixtureExport(env.DB, workspaceId, flowId, onlyPrint)).responses.map(row => row.id).sort()).toEqual([early.responseId, latest.responseId, test.responseId].sort())

    const [csv] = await spreadsheet(f.flow, 'csv')
    const [xlsx, questions] = await spreadsheet(f.flow, 'xlsx')
    for (const [header, ...rows] of [csv, xlsx]) {
      expect(rows.map(row => row[0]).sort()).toEqual(expected)
      expect(new Set(header).size).toBe(header.length)
      for (const row of rows) {
        const truth = stored.find(item => item.id === row[0])!
        expect(row[header.indexOf('revision_number')]).toBe(String(truth.revision))
        expect(row[header.indexOf('is_test')]).toBe(String(truth.test))
        expect(row[header.indexOf('response_state')]).toBe('released')
      }
      const oldRow = rows.find(row => row[0] === early.responseId)!
      const newRow = rows.find(row => row[0] === latest.responseId)!
      expect(oldRow[header.indexOf('Project type')]).toBe('Poster')
      expect(oldRow[header.indexOf('Which brief?')]).toBe('')
      expect(newRow[header.indexOf('Which brief?')]).toBe('Art print')
      expect(newRow[header.indexOf('Project type')]).toBe('')
      expect(newRow[header.indexOf('Delivery month')]).toBe('August')
      expect(oldRow[header.indexOf('Delivery month')]).toBe('')
      expect(JSON.parse(oldRow[header.indexOf('omitted_questions_json')]).map((item: { stepId: string }) => item.stepId)).toEqual([pages.id])
      expect(rows.find(row => row[0] === late.responseId)![header.indexOf('Print size')]).toBe('')
      expect(rows.find(row => row[0] === late.responseId)![header.indexOf('Page count')]).toBe('4')
    }
    const [columns, ...metadata] = questions
    const offered = metadata.filter(row => row[columns.indexOf('choice_id')] === print.id)
    expect(offered.map(row => ['revision_number', 'label', 'choice_value', 'choice_label'].map(field => row[columns.indexOf(field)])))
      .toEqual([['2', 'Which brief?', 'art', 'Art print'], ['1', 'Project type', 'print', 'Poster']])
    expect(new Set(offered.map(row => row[columns.indexOf('sav_code')])).size).toBe(1)
    await flows.closeFlow(workspaceId, flowId, f.operatorId)
    await expect(f.final(abandoned, printAnswers('Closed'))).rejects.toMatchObject({ code: 'FLOW_CLOSED' })
    expect((await exported()).responses.map(row => row.id).sort()).toEqual(expected)
  }, 60_000)

contract(['LEDG-004', 'LEDG-005'], 'a question named is_test cannot displace the test flag, even across spreadsheet parts', async () => {
  const f = await foundationFixture('studio-columns')
  await f.add({ kind: 'question', questionType: 'short_text', prompt: 'is_test', required: true })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Received' })
  const publication = await f.publish()
  if (publication.kind !== 'published') throw new Error('The test form was not published.')
  const stepId = (await f.draft()).steps[0].id
  const original = await f.start()
  await f.mature(original.sessionId)
  const live = await f.final(original, [{ stepId, value: 'Original' }])
  // The first part contains 32 rows. The older live answer follows the marked tests.
  for (let index = 0; index < 32; index++) {
    await f.services.responses.recordTestResponse({ ...f.flow, operatorId: f.operatorId,
      revisionId: publication.revision.id, answers: [{ stepId, value: `Trial ${index}` }] })
  }
  for (const format of ['csv', 'xlsx'] as const) {
    const [[header, ...rows]] = await spreadsheet(f.flow, format)
    expect(rows).toHaveLength(33)
    expect(header.slice(-2)).toEqual(['is_test', 'is_test (2)'])
    expect(rows.filter(row => row[header.indexOf('is_test')] === '0').map(row => row[0])).toEqual([live.responseId])
    expect(rows.find(row => row[0] === live.responseId)?.at(-1)).toBe('Original')
    expect(rows.filter(row => row[header.indexOf('is_test')] === '1')).toHaveLength(32)
  }
}, 60_000)

contract(['LOGIC-001', 'FIELD-008', 'RSLT-002', 'LEDG-001', 'LEDG-004', 'LEDG-005'],
  'a returning print order keeps its own wording and published choice value across Results, JSON, CSV and XLSX', async () => {
    const f = await foundationFixture('print-order-recall')
    const { flows, responses, reporting } = f.services
    const { workspaceId, flowId } = f.flow
    await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Name', required: true })
    await f.add({ kind: 'question', questionType: 'number', prompt: 'Copies', required: true })
    await f.add({ kind: 'question', questionType: 'yes_no', prompt: 'Deliver?', required: true })
    await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Delivery address', required: true })
    const [name, copies, deliver, address] = (await f.draft()).steps
    const version = async () => (await f.draft()).flow.draftVersion
    await flows.updateScreen({ ...f.flow, expectedVersion: await version(), stepId: deliver.id,
      layout: { kind: 'page', title: 'Delivery', questionIds: [deliver.id, address.id] } })
    await flows.updateBuilderDraft({ ...f.flow, expectedVersion: await version(), stepId: address.id, prompt: address.prompt,
      required: true, questionSettings: { showWhen: { kind: 'test', stepId: deliver.id, operator: 'equals', value: true } } })
    await flows.updateFormSettings({ ...f.flow, expectedVersion: await version(), settings: {
      identityMode: 'anonymous', hiddenFields: [{ id: 'desk', name: 'desk', type: 'text', category: 'plain' }],
      calculations: [{ id: 'sheets', name: 'Sheets', type: 'number', expression: {
        kind: 'multiply', left: { kind: 'answer', stepId: copies.id }, right: { kind: 'literal', value: 2 },
      } }],
    } })
    const prompt = `Print for {{${name.id}}} at {{hidden:desk}}`
    const choice = `Poster for {{${name.id}}}, {{variable:sheets}} sheets [{{${address.id}}}]`
    await f.add({ kind: 'question', questionType: 'single_choice', prompt, required: true,
      choices: [{ value: 'poster', label: choice }, { value: 'card', label: 'Card' }] })
    const { steps: [, , , , item], choices: [poster, card] } = await f.draft()
    await f.add({ kind: 'question', questionType: 'short_text', prompt: `Notes for {{${item.id}}}?`, required: false })
    await f.add({ kind: 'completion', questionType: null, prompt: `Thanks, {{${name.id}}}!` })
    const [notes, done] = (await f.draft()).steps.slice(-2)
    // Only posters reach the optional notes. Skipping the answer still leaves the question on the path.
    await flows.updateBuilderDraft({ ...f.flow, expectedVersion: await version(), stepId: item.id, required: true,
      prompt, choices: [poster, card], nextStepId: done.id })
    await flows.replaceDraftBranchRules({ ...f.flow, expectedVersion: await version(), rules: [
      { sourceStepId: item.id, predicateKind: 'equals', expectedValue: poster.id, position: 0, destinationStepId: notes.id },
    ] })
    await f.publish()
    const returning = await f.start()
    const graph = await new FlowRepository(createDatabase(env.DB), env.DB).getRevisionGraph(returning.revisionId)
    const saved = validateSavedAnswers(graph, null, deliver.id, [{ stepId: name.id, value: 'Nell' },
      { stepId: copies.id, value: 3 }, { stepId: deliver.id, value: true }, { stepId: address.id, value: '12 Fern Lane' }])
    const visit = { slug: f.slug, sessionId: returning.sessionId, sessionToken: returning.sessionToken, stepId: address.id }
    await responses.advancePublicSession(visit)
    await responses.advancePublicSession(visit)
    expect((await reporting.ledger(workspaceId, flowId, {})).total).toBe(0)
    const other = await f.start()
    await flows.updateBuilderDraft({ ...f.flow, expectedVersion: await version(), stepId: item.id, required: true,
      prompt: 'Print format', choices: [{ ...poster, value: 'large', label: `Large for {{${name.id}}}` }, card], nextStepId: done.id })
    await f.publish()
    const submit = async (session: typeof returning, prefix: typeof saved, desk: string) => {
      await f.mature(session.sessionId)
      return responses.submitPublicResponse({ slug: f.slug, sessionId: session.sessionId, sessionToken: session.sessionToken,
        loadTime: await f.loadTime(session), idempotencyKey: crypto.randomUUID(), hidden: { desk },
        answers: [...prefix, { stepId: item.id, value: poster.id }] })
    }
    const late = await submit(returning, [...saved.slice(0, 2), { stepId: deliver.id, value: false }], 'West')
    const questions = () => reporting.questions(workspaceId, flowId, returning.revisionId)
    expect((await questions()).find(q => q.id === address.id)).toMatchObject({ reached: 1, answered: 0, dropped: 0 })
    const second = await submit(other, [{ stepId: name.id, value: 'Kit' }, { stepId: copies.id, value: 4 },
      { stepId: deliver.id, value: true }, { stepId: address.id, value: '7 Birch Way' }], 'East')
    const latest = await submit(await f.start(), [{ stepId: name.id, value: 'Lou' }, { stepId: copies.id, value: 1 },
      { stepId: deliver.id, value: false }], 'North')
    expect((await questions()).find(q => q.id === address.id)).toMatchObject({ reached: 2, answered: 1, dropped: 0 })
    expect((await questions()).find(q => q.id === item.id)).toMatchObject({ prompt, answered: 2, choices: expect.arrayContaining([expect.objectContaining({ id: poster.id, label: choice })]) })

    const ledger = await reporting.ledger(workspaceId, flowId, {})
    const json = await fixtureExport(env.DB, workspaceId, flowId, {})
    const [csv] = await spreadsheet(f.flow, 'csv')
    const [xlsx, metadata] = await spreadsheet(f.flow, 'xlsx')
    expect(JSON.stringify([ledger, json, csv, xlsx])).not.toContain('12 Fern Lane')
    expect(JSON.stringify(metadata)).not.toMatch(/Nell|Kit|Lou/)
    const shared = 'Print for [Name] at [hidden field]'
    for (const [id, heading, label, displayValue, value, sheets] of [
      [late.responseId, shared, 'Print for Nell at West', 'Poster for Nell, 6 sheets []', 'poster', 6],
      [second.responseId, shared, 'Print for Kit at East', 'Poster for Kit, 8 sheets [7 Birch Way]', 'poster', 8],
      [latest.responseId, 'Print format', 'Print format', 'Large for Lou', 'large', 2],
    ] as const) {
      const row = ledger.responses.find(row => row.id === id)!
      expect(row.answers.find(answer => answer.stepId === item.id)).toMatchObject({ label, displayValue, value: poster.id })
      expect(row.omittedQuestions.map(question => question.label)).toContain(`Notes for ${displayValue}?`)
      expect(row.calculations).toMatchObject([{ id: 'sheets', value: sheets }])
      const exported = json.responses.find(row => row.id === id)!
      expect(exported.answers.find(answer => answer.stepId === item.id)).toMatchObject({ label, displayValue, value })
      for (const [header, ...rows] of [csv, xlsx]) {
        expect(header.join()).not.toMatch(/Nell|Kit|Lou|\{\{/)
        expect(header).toContain(heading)
        const cells = rows.find(cells => cells[0] === id)!
        expect(cells[header.indexOf(heading)]).toBe(displayValue)
        expect(cells[header.indexOf(heading === shared ? 'Print format' : shared)]).toBe('')
        expect(JSON.parse(cells[header.indexOf('answers_json')])).toEqual(exported.answers)
      }
    }
  }, 60_000)
