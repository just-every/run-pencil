import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import manifest from '../../seed.json' with { type: 'json' }

// Use the disposable installation's autonomous policy. The respondent has
// neither an operator cookie nor a manager grant.
export async function checkPublishedFeedback({ mcp, post, reader }) {
  async function call(verb, args, bearer) {
    const { response, body } = await mcp('tools/call', { name: `pencil.flows.${verb}`, arguments: args }, bearer)
    assert.equal(response.status, 200)
    assert.ok(body.result?.structuredContent && !body.result.isError, verb)
    return body.result.structuredContent
  }
  const slug = `feedback-${randomUUID()}`
  const { id: flowId } = await call('create', { title: 'Counter service', slug, template: 'feedback', idempotency_key: randomUUID() })
  const read = () => call('read', { flowId }, reader)
  const draft = await read()
  assert.equal(draft.flow.currentPublishedRevisionId, null)
  const write = flow => ({ flowId, expectedVersion: flow.draftVersion, expected_revision: flow.draftVersion, idempotency_key: randomUUID() })
  await call('publish', write(draft.flow))
  const path = `/api/public/flows/${slug}`
  const started = await post(`${path}/sessions`, { deviceClass: 'mobile', source: 'direct' })
  assert.equal(started.status, 201)
  const { sessionId, sessionToken, loadTime, flow, revisionId } = await started.json()
  const question = flow.steps.find(step => step.questionType === 'long_text')
  const choice = flow.choices[0]
  const prompt = 'Which item was missing from the menu?'
  await call('update_step', { ...write((await read()).flow), stepId: question.id, prompt, required: question.required })
  await wait(manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000)
  const marker = 'Please put the collection sign above the counter.'
  const submissionDay = new Date().toISOString().slice(0, 10)
  const submitted = await post(`${path}/responses`, {
    sessionId, sessionToken, loadTime, idempotencyKey: randomUUID(),
    answers: [{ stepId: choice.stepId, value: choice.id }, { stepId: question.id, value: marker }],
  })
  assert.equal(submitted.status, 201)
  await submitted.body?.cancel()

  const listed = await call('list', { status: 'open' }, reader)
  const current = await read()
  assert.equal(listed.flows.find(item => item.id === flowId).currentPublishedRevisionId, revisionId)
  assert.equal(current.flow.currentPublishedRevisionId, revisionId)
  assert.notEqual(current.revision.id, revisionId)
  assert.equal(current.flow.hasUnpublishedChanges, true)
  assert.equal(current.steps.find(step => step.id === question.id).prompt, prompt)
  const results = await call('results', { flowId, revisionId: current.flow.currentPublishedRevisionId }, reader)
  const selection = results.questions.find(item => item.id === choice.stepId)
  assert.equal(selection.answered, 1)
  assert.equal(selection.distribution.find(option => option.value === choice.id).count, 1)
  // A submission and read can straddle midnight UTC.
  if (submissionDay === new Date().toISOString().slice(0, 10)) {
    assert.equal(selection.nativeToday.completedOnUtc, submissionDay)
    assert.equal(selection.nativeToday.answered, 1)
    assert.deepEqual(selection.nativeToday.distribution, selection.distribution.map(({ value, count }) => ({ value, count })))
  }
  const answered = results.questions.find(item => item.id === question.id)
  assert.equal(answered.nativeToday, undefined)
  assert.equal(answered.prompt, question.prompt)
  assert.equal(answered.answered, 1)
  assert.equal(answered.testAnswered, 0)
  assert.deepEqual(answered.summary.texts, [marker])
  assert.deepEqual((await read()).flow, current.flow)
  console.log('Pencil manager read one anonymous response against the published prompt while a changed draft stayed private')
}
