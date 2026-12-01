import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import type { BuilderDraft, FlowStep } from '../../src/core/app/api'
import { googleHttp } from './google-import-http'
import { foundationFixture } from './foundation-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

contract(['FIELD-011', 'FLOW-002', 'FLOW-012'], 'validates statement media and static link origins at publish and reaches a statement through a branch', async () => {
  const http = await googleHttp()
  const json = async <T,>(response: Response) => {
    expect(response.ok, await response.clone().text()).toBe(true)
    return response.json() as Promise<T>
  }
  const { id } = await json<{ id: string }>(await http.call('/api/app/flows', { title: 'Conditioned information', slug: 'statement-validation' }))
  const base = `/api/app/flows/${id}`
  const read = async () => json<BuilderDraft>(await http.call(`${base}/draft`))
  const add = async (step: Partial<FlowStep>, afterStepId?: string) => (await json<{ step: FlowStep }>(
    await http.call(`${base}/draft/steps`, { expectedVersion: (await read()).flow.draftVersion, step, afterStepId })
  )).step
  const first = await add({ kind: 'question', questionType: 'yes_no', prompt: 'New here?', required: true })
  const last = await add({ kind: 'question', questionType: 'short_text', prompt: 'Your request', required: true })
  await add({ kind: 'completion', questionType: null, prompt: 'Received' })
  const statement = await add({
    kind: 'statement', questionType: null, prompt: 'What happens next', helperText: '[Guide](https://example.com/guide)',
    questionSettings: { statementImage: { url: 'https://example.com/diagram.png', alt: '' }, continueLabel: 'I am ready' },
  }, first.id)

  const otherCompany = await googleHttp()
  expect((await otherCompany.call(`${base}/draft`)).status).toBe(404)
  expect((await otherCompany.call(`${base}/draft/steps`, {
    expectedVersion: (await read()).flow.draftVersion, afterStepId: first.id,
    step: { kind: 'statement', questionType: null, prompt: 'Other company statement' },
  })).status).toBe(404)

  const draft = await read()
  await json(await http.call(`${base}/draft/settings`, { expectedVersion: draft.flow.draftVersion, settings: { ...draft.formSettings, statementOrigins: ['https://example.com'] } }, { method: 'PUT' }))
  const save = async (update: Record<string, unknown>) => json(await http.call(`${base}/draft`, { expectedVersion: (await read()).flow.draftVersion, required: false, ...update }, { method: 'PUT' }))
  await save({
    stepId: first.id, prompt: first.prompt, required: true, nextStepId: last.id,
    rules: [{ sourceStepId: first.id, destinationStepId: statement.id, predicateKind: 'equals', expectedValue: true, position: 0 }],
  })
  const publish = async () => http.call(`${base}/publish`, { expectedVersion: (await read()).flow.draftVersion })
  const refused = await publish()
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ details: expect.arrayContaining([{ stepId: statement.id, reason: 'A statement image needs alt text.' }]) })
  expect((await http.call('/api/public/flows/statement-validation', undefined, { auth: false })).status).toBe(404)

  const settings = { statementImage: { url: 'https://example.com/diagram.png', alt: 'A diagram of the next steps' }, continueLabel: 'I am ready' }
  await save({ stepId: statement.id, prompt: statement.prompt, helperText: '[Bad](https://other.example/guide)', questionSettings: settings })
  const badLink = await publish()
  expect(badLink.status).toBe(400)
  expect(await badLink.json()).toMatchObject({ details: expect.arrayContaining([{ stepId: statement.id, reason: 'Statement links must use approved HTTPS origins.' }]) })
  await save({ stepId: statement.id, prompt: statement.prompt, helperText: statement.helperText, questionSettings: settings })
  const preview = await json<{ screens: Array<{ stepId: string; selectedRuleId: string | null }> }>(await http.call(`${base}/draft/preview`, { answers: { [first.id]: true } }))
  expect(preview.screens.slice(0, 3).map(step => step.stepId)).toEqual([first.id, statement.id, last.id])
  expect(preview.screens[0].selectedRuleId).toBeTruthy()
  await json(await publish())
  const published = await json<{ steps: FlowStep[] }>(await http.call('/api/public/flows/statement-validation', undefined, { auth: false }))
  expect(published.steps[1]).toMatchObject({ id: statement.id, kind: 'statement', questionType: null, required: false, questionSettings: settings })

  const copy = await json<{ step: FlowStep }>(await http.call(`${base}/draft/steps/${statement.id}/duplicate`, { expectedVersion: (await read()).flow.draftVersion }))
  expect(copy.step).toMatchObject({ position: 2, kind: 'statement', nextStepId: last.id, questionSettings: settings })
  expect(copy.step.id).not.toBe(statement.id)
  expect((await read()).steps[1].nextStepId).toBe(copy.step.id)
  await json(await publish())
})

contract(['FIELD-011', 'RSLT-002'], 'counts a classic page statement as reached and dropped with the page before any answer is saved', async () => {
  const f = await foundationFixture('statement-page-drop-off')
  await f.add({ kind: 'question', questionType: 'yes_no', prompt: 'Ready to start?' })
  await f.add({ kind: 'question', questionType: 'short_text', prompt: 'Your name' })
  await f.add({ kind: 'completion', questionType: null, prompt: 'Thank you' })
  const draft = await f.draft()
  const [first, last] = draft.steps
  await f.services.flows.updateScreen({ ...f.flow, stepId: first.id, expectedVersion: draft.flow.draftVersion, layout: { kind: 'page', title: 'Start here', questionIds: [first.id, last.id] } })
  await f.services.flows.addDraftStep({ ...f.flow, expectedVersion: (await f.draft()).flow.draftVersion, afterStepId: first.id, step: { kind: 'statement', questionType: null, prompt: 'About your name' } })
  const statement = (await f.draft()).steps[1]
  await f.publish()
  const abandoned = await f.start()
  const report = async () => (await f.services.reporting.questions(f.scope.workspaceId, f.flow.flowId, abandoned.revisionId)).find(step => step.id === statement.id)
  expect(await report()).toMatchObject({ kind: 'statement', reached: 1, dropped: 0, answered: 0 })
  await f.services.responses.expireSessions('2100-01-01T00:00:00.000Z', 1000)
  expect(await env.DB.prepare('SELECT id FROM respondent_sessions WHERE id = ?').bind(abandoned.sessionId).first()).toBeNull()
  expect(await report()).toMatchObject({ kind: 'statement', reached: 1, dropped: 1, answered: 0 })
})

contract('FIELD-011', 'retains a Typeform welcome and two later statements in ordered import review and the native draft', async () => {
  const http = await googleHttp()
  const title = 'Imported instructions'
  const definition = JSON.stringify({
    id: 'orientation', title,
    welcome_screens: [{ ref: 'welcome', title: 'Welcome to orientation' }],
    fields: [
      { ref: 'first', type: 'yes_no', title: 'New here?' },
      { ref: 'instructions', type: 'statement', title: 'Read the instructions', properties: { description: '**Read the guide**', button_text: 'I read it' }, attachment: { type: 'image' } },
      { ref: 'notes', type: 'statement', title: 'A second note' },
      { ref: 'second', type: 'short_text', title: 'Your request' },
    ],
  })
  const { report } = await http.commit({ definition, csv: '' })
  const structure = [
    ['welcome', 'Welcome to orientation'], ['question', 'New here?'], ['statement', 'Read the instructions'],
    ['statement', 'A second note'], ['question', 'Your request'], ['completion', 'Thank you'],
  ]
  expect(report.structure?.map(step => [step.kind, step.prompt])).toEqual(structure)
  expect(report.questions.map(step => step.prompt)).toEqual(['New here?', 'Your request'])
  expect(report.structure?.[2].settings).toEqual({ continueLabel: 'I read it' })
  expect(report.report).toEqual(expect.arrayContaining([
    expect.objectContaining({ location: '/fields/1', state: 'changed', reason: expect.stringContaining('retained as literal text') }),
    expect.objectContaining({ location: '/fields/1/attachment', state: 'unsupported' }),
  ]))
  const response = await http.call(`/api/app/flows/${report.flowId}/draft`)
  expect(response.ok, await response.clone().text()).toBe(true)
  const draft = await response.json<BuilderDraft>()
  expect(draft.steps.map(step => [step.kind, step.prompt])).toEqual(structure)
  expect(draft.steps[2].nextStepId).toBe(draft.steps[3].id)
  expect(draft.steps[2].helperText).toBe('\\*\\*Read the guide\\*\\*')
})

contract(['FIELD-011', 'FIELD-012', 'IMPORT-007'], 'preserves Typeform jumps into and out of a group with leading and inline statements', async () => {
  const http = await googleHttp()
  const jump = (ref: string, destination: string) => ({ type: 'field', ref, actions: [{ action: 'jump', details: { to: { type: 'field', value: destination } }, condition: { op: 'always' } }] })
  const definition = JSON.stringify({
    id: 'groups-with-instructions', title: 'Group instructions',
    fields: [
      { ref: 'first', type: 'yes_no', title: 'New here?' },
      { ref: 'group', type: 'group', title: 'Orientation', properties: { fields: [
        { ref: 'read-first', type: 'statement', title: 'Read this before the group' },
        { ref: 'group-first', type: 'short_text', title: 'Your name' },
        { ref: 'read-mid', type: 'statement', title: 'Note for the group', properties: { button_text: 'Read' } },
        { ref: 'group-last', type: 'yes_no', title: 'Ready to start?' },
      ] } },
      { ref: 'last', type: 'short_text', title: 'Your request' },
    ],
    logic: [jump('first', 'group'), jump('group', 'last')],
  })
  const { report } = await http.commit({ definition, csv: '' })
  expect(report.report).toEqual(expect.arrayContaining([
    expect.objectContaining({ location: '/logic/0/actions/0', state: 'imported', change: 'New here? → Read this before the group (default)' }),
    expect.objectContaining({ location: '/logic/1/actions/0', state: 'imported', change: 'Ready to start? → Your request (default)' }),
    expect.objectContaining({ location: '/fields/1', state: 'changed', reason: expect.stringContaining('use the group’s navigation') }),
  ]))
  const [first, leading, anchor, inline, last] = report.structure!
  expect(leading.kind).toBe('statement')
  expect(anchor.settings.screen).toMatchObject({ questionIds: [anchor.id, inline.id, last.id] })
  expect(inline).toMatchObject({ kind: 'statement', settings: { continueLabel: 'Read' } })
  const response = await http.call(`/api/app/flows/${report.flowId}/draft`)
  expect(response.ok, await response.clone().text()).toBe(true)
  const draft = await response.json<BuilderDraft>()
  expect(draft.steps.slice(0, 5).map(step => step.nextStepId)).toEqual(draft.steps.slice(1, 6).map(step => step.id))
  expect(draft.steps[0].id).toBe(first.id)
})

contract(['FIELD-011', 'IMPORT-007'], 'keeps a Google Forms text item in navigation without presenting it as a CSV answer column', async () => {
  const http = await googleHttp()
  const textQuestion = (id: string, title: string) => ({ itemId: `${id}-item`, title, questionItem: { question: { questionId: id, textQuestion: {} } } })
  const { report } = await http.commit({
    source: 'google-forms',
    definition: JSON.stringify({
      info: { title: 'Google instructions' },
      items: [
        { itemId: 'start', title: 'Read this first', textItem: {} },
        textQuestion('first', 'Your name'),
        { itemId: 'csv:1', title: 'Before your request', description: 'Check the service hours.', textItem: { unsupportedProperty: true } },
        textQuestion('second', 'Your request'),
      ],
    }),
    csv: 'Timestamp,Your name,Your request\n',
  })
  expect(report.questions.map(step => step.prompt)).toEqual(['Your name', 'Your request'])
  expect(report.structure?.map(step => [step.kind, step.prompt])).toEqual([
    ['welcome', 'Welcome'], ['statement', 'Read this first'], ['question', 'Your name'], ['statement', 'Before your request'], ['question', 'Your request'], ['completion', 'Thank you'],
  ])
  expect(report.report).toEqual(expect.arrayContaining([
    expect.objectContaining({ location: '/welcome', state: 'changed' }),
    expect.objectContaining({ location: '/items/2/textItem/unsupportedProperty', state: 'unsupported' }),
  ]))
  expect(report.columns.map(column => column.target)).toEqual(['submittedAt', ...report.questions.map(step => step.id)])
  const response = await http.call(`/api/app/flows/${report.flowId}/draft`)
  expect(response.ok, await response.clone().text()).toBe(true)
  const draft = await response.json<BuilderDraft>()
  expect(draft.steps.slice(0, -1).map(step => step.nextStepId)).toEqual(draft.steps.slice(1).map(step => step.id))
})
