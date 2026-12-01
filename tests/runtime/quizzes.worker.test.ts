import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import type { BuilderDraft, PublicFlow } from '../../src/core/app/api'
import type { Crosstab } from '../../src/core/features/reporting/crosstab'
import { quizReport, type QuizReport } from '../../src/core/features/reporting/quizReport'
import { issueLoadTime } from '../../src/core/features/traffic/loadTime'
import type { FormSettings } from '../../src/core/shared/hiddenFields'
import type { QuizReceipt, QuizSettings } from '../../src/core/shared/quiz'
import { contract } from '../../src/test/contract'
import { archiveFixture, restoreFixture } from './archive-fixture'
import { googleHttp } from './google-import-http'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

type Session = { sessionId: string; sessionToken: string; revisionId: string; flow: PublicFlow }
type Receipt = { responseId: string; completionStepId: string; disposition: string; idempotent: boolean; redirectUrl: string | null; quiz: QuizReceipt }
type Step = { kind: string; questionType: string | null; prompt: string; required?: boolean; choices?: Array<{ value: string; label: string }> }

async function accepted<T>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
}

function choiceQuestion(prompt: string, labels: string[], required = true, questionType = 'single_choice'): Step {
  return { kind: 'question', questionType, prompt, required, choices: labels.map((label, index) => ({ label, value: String(index) })) }
}
const completion = (prompt: string): Step => ({ kind: 'completion', questionType: null, prompt })

async function fixture(steps: Step[]) {
  const { call, workspace } = await googleHttp()
  const slug = `quiz-${crypto.randomUUID()}`
  const { id } = await accepted<{ id: string }>(await call('/api/app/flows', { title: 'Quiz proof', slug }), 201)
  const base = `/api/app/flows/${id}`, publicBase = `/api/public/flows/${slug}`
  const read = async () => accepted<BuilderDraft>(await call(`${base}/draft`))
  for (const step of steps) await accepted(await call(`${base}/draft/steps`, { expectedVersion: (await read()).flow.draftVersion, step }), 201)
  const setQuiz = async (quiz: QuizSettings, hiddenFields: FormSettings['hiddenFields'] = []) => accepted(await call(`${base}/draft/settings`, {
    expectedVersion: (await read()).flow.draftVersion, settings: { identityMode: 'anonymous', hiddenFields, quiz },
  }, { method: 'PUT' }))
  const publishRequest = async () => call(`${base}/publish`, { expectedVersion: (await read()).flow.draftVersion })
  const publish = async () => (await accepted<{ revision: { id: string } }>(await publishRequest(), 201)).revision.id
  const start = async () => accepted<Session>(await call(`${publicBase}/sessions`, { deviceClass: 'desktop', source: 'direct' }, { auth: false }), 201)
  const submit = async (answers: Record<string, unknown>, options: { session?: Session; hidden?: Record<string, string>; honeypot?: string } = {}) => {
    const session = options.session ?? await start()
    const input = { sessionId: session.sessionId, sessionToken: session.sessionToken, idempotencyKey: crypto.randomUUID(),
      loadTime: await issueLoadTime(env.SESSION_SECRET, session.revisionId, Date.now() - 5000), answers: Object.entries(answers).map(([stepId, value]) => ({ stepId, value })),
      hidden: options.hidden, honeypot: options.honeypot, quiz: { score: 999, passed: true } }
    const receipt = await accepted<Receipt>(await call(`${publicBase}/responses`, input, { auth: false }), 201)
    return { receipt, input }
  }
  const report = async (revisionId: string) => accepted<QuizReport>(await call(`${base}/quiz-report?revisionId=${revisionId}`))
  const cross = async (revisionId: string, rows: string, columns: string) => accepted<Crosstab>(await call(`${base}/crosstab?${new URLSearchParams({ revisionId, rows, columns })}`))
  const draft = await read()
  const choices = (id: string) => draft.choices.filter(choice => choice.stepId === id).map(choice => choice.id)
  return { call, workspace, base, publicBase, draft, read, choices, setQuiz, publish, publishRequest, start, submit, report, cross }
}

contract('LOGIC-004', 'grades only on-path choices, returns feedback and completion rules, and keeps scores on the original revision', async () => {
  const f = await fixture([
    choiceQuestion('Pick a colour.', ['Blue', 'Green']),
    { kind: 'question', questionType: 'yes_no', required: true, prompt: 'Take the bonus question?' },
    choiceQuestion('Pick the two shapes.', ['Circle', 'Triangle', 'Square'], false, 'multiple_choice'),
    completion('Thanks for trying'), completion('You passed'),
  ])
  const [colour, gate, shapes, ordinary, pass] = f.draft.steps
  const [blue, green] = f.choices(colour.id), [circle, triangle, square] = f.choices(shapes.id)
  const quiz: QuizSettings = {
    mode: 'graded', passPoints: 7,
    questions: [
      { stepId: colour.id, choices: [{ choiceId: blue, points: 4, correct: true }, { choiceId: green, points: 1, correct: false }], correctFeedback: 'Blue is correct.', incorrectFeedback: 'The correct choice is blue.' },
      { stepId: shapes.id, choices: [{ choiceId: circle, points: 2, correct: true }, { choiceId: triangle, points: 0, correct: false }, { choiceId: square, points: 1, correct: true }], correctFeedback: 'Both shapes are correct.', incorrectFeedback: 'Select the circle and square.' },
    ],
    rules: [{ completionStepId: pass.id, condition: { kind: 'group', join: 'and', conditions: [
      { kind: 'test', stepId: 'quiz:score', operator: 'greater_than_or_equal', value: 7 },
      { kind: 'test', stepId: 'hidden:edition', operator: 'equals', value: 'standard' },
    ] } }],
  }
  const hidden: FormSettings['hiddenFields'] = [{ id: 'edition', name: 'edition', type: 'text', category: 'plain' }]
  await f.setQuiz(quiz, hidden)
  await accepted(await f.call(`${f.base}/draft/branches`, { expectedVersion: (await f.read()).flow.draftVersion, rules: [
    { sourceStepId: gate.id, predicateKind: 'equals', expectedValue: false, destinationStepId: ordinary.id, position: 0,
      condition: { kind: 'test', stepId: gate.id, operator: 'equals', value: false } },
  ] }, { method: 'PUT' }))
  const revisionId = await f.publish()
  const publicFlow = await accepted<PublicFlow>(await f.call(f.publicBase, undefined, { auth: false }))
  expect(publicFlow.formSettings?.quiz).toBeUndefined()
  expect(JSON.stringify(publicFlow)).not.toContain('Blue is correct.')
  const session = await f.start()
  expect(session.flow.formSettings?.quiz).toBeUndefined()

  const answerKey = { [colour.id]: blue, [gate.id]: true, [shapes.id]: [circle, square] }
  const perfect = await f.submit(answerKey, { hidden: { edition: 'Standard' } })
  expect(perfect.receipt).toMatchObject({ completionStepId: pass.id, disposition: 'released', quiz: {
    score: 7, passed: true, feedback: [
      { stepId: colour.id, correct: true, text: 'Blue is correct.' },
      { stepId: shapes.id, correct: true, text: 'Both shapes are correct.' },
    ],
  } })
  const skipped = await f.submit({ [colour.id]: green, [gate.id]: false, [shapes.id]: [circle, square] })
  expect(skipped.receipt).toMatchObject({ completionStepId: ordinary.id, quiz: {
    score: 1, passed: false, feedback: [{ stepId: colour.id, correct: false, text: 'The correct choice is blue.' }],
  } })
  const partial = await f.submit({ [colour.id]: blue, [gate.id]: true, [shapes.id]: [circle, triangle] })
  expect(partial.receipt).toMatchObject({ completionStepId: ordinary.id, quiz: {
    score: 6, passed: false, feedback: [{ correct: true }, { correct: false, text: 'Select the circle and square.' }],
  } })
  const quarantined = await f.submit(answerKey, { honeypot: 'automation' })
  expect(quarantined.receipt.disposition).toBe('quarantined')
  expect(await f.report(revisionId)).toMatchObject({ mode: 'graded', scored: 3, passed: 1, passRate: 1 / 3, passPoints: 7,
    distribution: [{ score: 1, count: 1 }, { score: 6, count: 1 }, { score: 7, count: 1 }],
    correctness: [{ stepId: colour.id, answered: 3, correct: 2 }, { stepId: shapes.id, answered: 2, correct: 1 }],
  })
  const scores = await f.cross(revisionId, 'quiz:score', `question:${gate.id}`)
  expect(scores.rows.map(row => row.label)).toEqual(['1', '6', '7'])
  expect(scores.total).toEqual({ withheld: true })
  const unrelated = await googleHttp()
  expect((await unrelated.call(`${f.base}/quiz-report?revisionId=${revisionId}`)).status).toBe(404)
  expect((await unrelated.call(`${f.base}/crosstab?${new URLSearchParams({ revisionId, rows: 'quiz:score', columns: `question:${gate.id}` })}`)).status).toBe(404)

  await f.setQuiz({ ...quiz, questions: [{ ...quiz.questions[0], choices: [{ choiceId: 'removed-choice', points: 4, correct: true }] }, quiz.questions[1]] }, hidden)
  const refusal = await f.publishRequest()
  expect(refusal.status).toBe(400)
  expect(await refusal.text()).toContain('Quiz scoring references a missing or repeated choice.')
  await f.setQuiz({ ...quiz, rules: [{ completionStepId: pass.id,
    condition: { kind: 'test', stepId: 'quiz:score', operator: 'greater_than', value: 100 } }] }, hidden)
  const impossible = await f.publishRequest()
  expect(impossible.status).toBe(400)
  expect(await impossible.text()).toContain('Quiz rule 1 cannot match any score')
  await f.setQuiz({ ...quiz, passPoints: 10, questions: [{ ...quiz.questions[0], choices: [{ choiceId: blue, points: 8, correct: true }] }, quiz.questions[1]] }, hidden)
  const secondRevision = await f.publish()
  const retainedSession = await f.submit(answerKey, { session })
  expect(retainedSession.receipt).toMatchObject({ completionStepId: ordinary.id, quiz: { score: 7, passed: true } })
  const replay = await accepted<Receipt>(await f.call(`${f.publicBase}/responses`, { ...perfect.input, answers: skipped.input.answers }, { auth: false }), 201)
  expect(replay).toEqual({ ...perfect.receipt, idempotent: true })
  const current = await f.submit(answerKey)
  expect(current.receipt).toMatchObject({ quiz: { score: 11, passed: true } })
  expect(await f.report(secondRevision)).toMatchObject({ scored: 1, distribution: [{ score: 11, count: 1 }] })
  expect(await f.report(revisionId)).toMatchObject({ scored: 4, passed: 2 })
})

contract(['LOGIC-004', 'RSLT-006'], 'picks personality outcomes and applies the normal crosstab shares, small-cell disclosure and chi-square rule', async () => {
  const f = await fixture([
    choiceQuestion('Which activity?', ['Build', 'Research', 'Neither'], false),
    choiceQuestion('Anything else?', ['Try a prototype', 'Read a study'], false),
    choiceQuestion('Which group?', ['First group', 'Second group']),
    completion('Thanks for answering'), completion('Build something'), completion('Dig into the data'),
  ])
  const [activity, bonus, group, ordinary, builder, analyst] = f.draft.steps
  const [build, research, neither] = f.choices(activity.id), [prototype, study] = f.choices(bonus.id)
  const groups = f.choices(group.id)
  await f.setQuiz({
    mode: 'personality', outcomes: [{ id: 'maker', label: 'Maker' }, { id: 'analyst', label: 'Analyst' }],
    questions: [
      { stepId: activity.id, choices: [{ choiceId: build, outcomeId: 'maker', points: 3 }, { choiceId: research, outcomeId: 'analyst', points: 3 }, { choiceId: neither, outcomeId: null, points: 0 }], feedback: 'Your first activity shaped your result.' },
      { stepId: bonus.id, choices: [{ choiceId: prototype, outcomeId: 'maker', points: 3 }, { choiceId: study, outcomeId: 'analyst', points: 3 }], feedback: '' },
    ],
    rules: [
      { completionStepId: builder.id, condition: { kind: 'test', stepId: 'quiz:outcome', operator: 'equals', value: 'maker' } },
      { completionStepId: analyst.id, condition: { kind: 'test', stepId: 'quiz:outcome', operator: 'equals', value: 'analyst' } },
    ],
  })
  const revisionId = await f.publish()
  async function collect(counts: number[], ties = false) {
    for (const [cell, count] of counts.entries()) {
      const maker = cell < 2
      for (let n = 0; n < count; n++) {
        const { receipt } = await f.submit({ [activity.id]: maker ? build : research, [group.id]: groups[cell % 2],
          ...(ties && cell === 0 && n === 0 ? { [bonus.id]: study } : {}) })
        expect(receipt).toMatchObject({ disposition: 'released', completionStepId: maker ? builder.id : analyst.id, quiz: {
          score: 3, outcome: maker ? { id: 'maker', label: 'Maker' } : { id: 'analyst', label: 'Analyst' },
          feedback: [{ stepId: activity.id, text: 'Your first activity shaped your result.' }],
        } })
      }
    }
  }
  await collect([5, 5, 5, 2], true)
  const cross = () => f.cross(revisionId, 'quiz:outcome', `question:${group.id}`)
  const guarded = await cross()
  expect(guarded.threshold).toBe(5)
  expect(guarded.rows.map(row => row.label)).toEqual(['Maker', 'Analyst'])
  expect(guarded.cells[1][1]).toEqual({ suppressed: true })
  expect(guarded.cells[0][1]).toEqual({ suppressed: false, count: 5, rowShare: { numerator: 5, denominator: 10, percentage: 50 }, columnShare: null })
  expect(guarded.cells[1][0]).toEqual({ suppressed: false, count: 5, rowShare: null, columnShare: { numerator: 5, denominator: 10, percentage: 50 } })
  expect(guarded.rowTotals).toEqual([{ withheld: false, count: 10 }, { withheld: true }])
  expect(guarded.columnTotals).toEqual([{ withheld: false, count: 10 }, { withheld: true }])
  expect(guarded.total).toEqual({ withheld: true })
  expect(guarded.chiSquare).toMatchObject({ offered: true, withheld: true })
  expect(await f.report(revisionId)).toMatchObject({ mode: 'personality', scored: 17, distribution: [{ score: 3, count: 17 }],
    outcomes: [{ id: 'maker', count: 10 }, { id: 'analyst', count: 7 }], noOutcome: 0,
  })

  await collect([3, 0, 0, 6])
  const full = await cross()
  expect(full.cells.map(row => row.map(cell => cell.suppressed ? null : cell.count))).toEqual([[8, 5], [5, 8]])
  expect(full.total).toEqual({ withheld: false, count: 26 })
  expect(full.chiSquare).toMatchObject({ offered: true, withheld: false, flagged: true, degreesOfFreedom: 1, minimumExpected: 6.5 })
  if (!full.chiSquare.offered || full.chiSquare.withheld) throw new Error('Expected a chi-square statistic.')
  expect(full.chiSquare.statistic).toBeCloseTo(4 * 1.5 ** 2 / 6.5)
  const blank = await f.submit({ [activity.id]: neither, [group.id]: groups[0] })
  expect(blank.receipt.completionStepId).toBe(ordinary.id)
  expect(blank.receipt.quiz.score).toBe(0)
  expect(blank.receipt.quiz.outcome).toBeUndefined()
  expect(await f.report(revisionId)).toMatchObject({ scored: 27, noOutcome: 1, distribution: [{ score: 0, count: 1 }, { score: 3, count: 26 }] })
  const erased = await f.call(`/api/app/responses/${blank.receipt.responseId}`, undefined, { method: 'DELETE' })
  expect(erased.ok, await erased.text()).toBe(true)
  expect(await f.report(revisionId)).toMatchObject({ scored: 26, noOutcome: 0 })
})

contract('LOGIC-004', 'preserves typed quiz rules when duplicating a flow or creating it from a team template', async () => {
  const f = await fixture([choiceQuestion('Pick a colour.', ['Blue', 'Green']), completion('Thanks'), completion('Passed')])
  const [question, , pass] = f.draft.steps
  const [blue] = f.choices(question.id)
  const hiddenFields: FormSettings['hiddenFields'] = [{ id: 'edition', name: 'edition', type: 'text', category: 'plain' }]
  const quiz: QuizSettings = {
    mode: 'graded', passPoints: 2,
    questions: [{ stepId: question.id, choices: [{ choiceId: blue, points: 2, correct: true }], correctFeedback: 'Correct choice.', incorrectFeedback: '' }],
    rules: [{ completionStepId: pass.id, condition: { kind: 'group', join: 'and', conditions: [
      { kind: 'test', stepId: 'quiz:score', operator: 'equals', value: 2 },
      { kind: 'test', stepId: question.id, operator: 'equals', value: blue },
      { kind: 'test', stepId: 'hidden:edition', operator: 'equals', value: blue },
      { kind: 'test', stepId: 'variable:bonus', operator: 'equals', value: 3 },
    ] } }],
  }
  await accepted(await f.call(`${f.base}/draft/settings`, {
    expectedVersion: (await f.read()).flow.draftVersion,
    settings: { identityMode: 'anonymous', hiddenFields, quiz, redirectOrigins: ['https://example.test'],
      calculations: [{ id: 'bonus', name: 'Bonus', type: 'number', expression: { kind: 'literal', value: 3 } }] },
  }, { method: 'PUT' }))
  await accepted(await f.call(`${f.base}/draft`, {
    expectedVersion: (await f.read()).flow.draftVersion, stepId: pass.id, prompt: pass.prompt, required: false,
    questionSettings: { redirect: { url: 'https://example.test/passed', parameters: [{ name: 'answer', operand: question.id }] } },
  }, { method: 'PUT' }))
  const template = await accepted<{ id: string }>(await f.call(`${f.base}/templates`, {
    name: 'Quiz template', source: 'draft', expectedVersion: (await f.read()).flow.draftVersion,
  }), 201)
  for (const path of [`${f.base}/duplicate`, `/api/app/templates/${template.id}/flows`]) {
    const slug = `quiz-copy-${crypto.randomUUID()}`
    const { id } = await accepted<{ id: string }>(await f.call(path, { title: 'Quiz copy', slug }), 201)
    const draft = await accepted<BuilderDraft>(await f.call(`/api/app/flows/${id}/draft`))
    const [copiedQuestion, , copiedPass] = draft.steps
    const copiedBlue = draft.choices.find(choice => choice.stepId === copiedQuestion.id && choice.label === 'Blue')!.id
    expect(copiedQuestion.id).not.toBe(question.id)
    expect(copiedBlue).not.toBe(blue)
    expect(copiedPass.id).not.toBe(pass.id)
    await accepted(await f.call(`/api/app/flows/${id}/publish`, { expectedVersion: draft.flow.draftVersion }), 201)
    const publicBase = `/api/public/flows/${slug}`
    const session = await accepted<Session>(await f.call(`${publicBase}/sessions`, { deviceClass: 'desktop', source: 'direct' }, { auth: false }), 201)
    const receipt = await accepted<Receipt>(await f.call(`${publicBase}/responses`, {
      sessionId: session.sessionId, sessionToken: session.sessionToken, idempotencyKey: crypto.randomUUID(),
      loadTime: await issueLoadTime(env.SESSION_SECRET, session.revisionId, Date.now() - 5000),
      answers: [{ stepId: copiedQuestion.id, value: copiedBlue }], hidden: { edition: blue },
    }, { auth: false }), 201)
    expect(receipt).toMatchObject({
      completionStepId: copiedPass.id, redirectUrl: 'https://example.test/passed?answer=Blue',
      quiz: { score: 2, passed: true, feedback: [{ stepId: copiedQuestion.id, text: 'Correct choice.', correct: true }] },
    })
  }
})

contract('LOGIC-004', 'restores the exact quiz revision and admitted score from a native archive', async () => {
  const f = await fixture([choiceQuestion('Pick a colour.', ['Blue', 'Green']), completion('Thanks')])
  const [question, end] = f.draft.steps
  const [blue] = f.choices(question.id)
  const settings: QuizSettings = {
    mode: 'graded', passPoints: 2, rules: [],
    questions: [{ stepId: question.id, choices: [{ choiceId: blue, correct: true, points: 2 }], correctFeedback: 'Correct choice.', incorrectFeedback: '' }],
  }
  await f.setQuiz(settings)
  const revisionId = await f.publish()
  const { receipt } = await f.submit({ [question.id]: blue })
  await applyD1Migrations(env.IMPORT_SECOND, __PENCIL_CORE_MIGRATIONS__)
  await restoreFixture(env.IMPORT_SECOND, await archiveFixture(env.DB, __PENCIL_CORE_MIGRATIONS__))
  const restoredRevision = await env.IMPORT_SECOND.prepare('SELECT form_settings_json AS settings FROM flow_revisions WHERE id = ?')
    .bind(revisionId).first<string>('settings')
  expect(JSON.parse(restoredRevision!).quiz).toEqual(settings)
  const restoredResponse = await env.IMPORT_SECOND.prepare('SELECT response_context_json AS context FROM responses WHERE id = ?')
    .bind(receipt.responseId).first<string>('context')
  expect(JSON.parse(restoredResponse!).quiz).toEqual({
    score: 2, passed: true, completionStepId: end.id, correctness: [{ stepId: question.id, correct: true }],
  })
  const { cutoff: _sourceCutoff, ...source } = await f.report(revisionId)
  const { cutoff: _restoredCutoff, ...restored } = await quizReport(env.IMPORT_SECOND, f.workspace, f.draft.flow.id, revisionId, {})
  expect(restored).toEqual(source)
})
