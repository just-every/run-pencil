import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { proveBusinessRefusals } from './business-refusals.mjs'

const ensure = (condition, message) => {
  if (!condition) {
    // These diagnostics are fixed literals below; no records, credentials,
    // arguments or captured mail are included in verifier output.
    console.error(`Pencil native journey: ${message}`)
    throw new Error(message)
  }
}
const code = answer => answer.result?._meta?.['com.runeditrun/error']?.code ?? answer.body?.error?.data?.code
const output = answer => {
  ensure(answer.status === 200 && !answer.result?.isError && answer.result?.structuredContent !== undefined, 'The native tool did not complete.')
  return answer.result.structuredContent
}
function personRequest({ request, origin, cookie }, path, init = {}) {
  return request(new URL(path, origin).href, { ...init, redirect: 'manual', headers: { Cookie: cookie, Origin: origin, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } })
}
async function personJson(context, path) {
  const response = await personRequest(context, path)
  ensure(response.ok, 'A native person read failed.')
  return response.json()
}
const nativeDraft = (context, flowId) => personJson(context, `/api/app/flows/${encodeURIComponent(flowId)}/draft`)

// Read only fresh audit pages. The native actor label must agree with the door's
// original agent/sponsor decision; caller-supplied text is never attribution.
let auditCursor = null
async function decisionFor(context, key) {
  let found
  for (let page = 0; page < 100; page++) {
    const result = await personJson(context, `/agents/api/audit${auditCursor ? `?after=${encodeURIComponent(auditCursor)}` : ''}`)
    ensure(Array.isArray(result.rows) && result.differs_from_policy === 0, 'The door audit differs from policy.')
    for (const row of result.rows) if (row.idempotency_key === key && row.outcome === 'done') found = row
    if (result.cursor === null || result.cursor === auditCursor) break
    auditCursor = result.cursor
    if (!result.rows.length) break
  }
  ensure(found, 'A completed native write has no completed door audit.')
  return found
}
async function nativeAttribution(context, flowId, key, held, kind) {
  const decision = await decisionFor(context, key)
  const native = await personJson(context, `/api/app/audit?flowId=${encodeURIComponent(flowId)}&limit=100`)
  const row = native.rows.find(item => (!kind || item.kind === kind) && item.actor?.id === decision.sponsor.id && item.actor.name === decision.label)
  ensure(row && decision.label === `${decision.agent.name} for ${decision.sponsor.name}`, 'Native and door attribution disagree.')
  if (held) ensure(typeof row.details.approvedBy === 'string' && row.details.approvedBy.length > 0, 'Native approval must name the real human approver separately from its agent preparer.')
}

let previewBefore
export async function beforeStep(context) {
  if (context.phase === 'autonomous' && context.step.id === 'list') auditCursor = null
  if (context.step.id === 'preview') previewBefore = await personJson(context, '/api/app/dashboard')
}
export async function afterStep(context) {
  const { step, args, result, phase } = context
  if (step.id === 'payment-attempt') {
    const response = await personRequest(context, '/api/app/payments/support', { method: 'POST', body: JSON.stringify(args) })
    ensure(response.ok && isDeepStrictEqual(await response.json(), result) && result.evidence === 'unavailable',
      'Unknown checkout must have the same private result through both doors.')
    return
  }
  if (step.id === 'payment-period') {
    const response = await personRequest(context, '/api/app/payments/period', { method: 'POST', body: JSON.stringify(args) })
    const native = response.ok ? await response.json() : {}
    const same = ({ observedAt, rows, ...rest }) => rest
    ensure(response.ok && isDeepStrictEqual(same(native), same(result)) && result.status === 'complete'
      && result.recordedNetCents === 0 && result.providerComparison === 'not_checked',
      'A new publication must report the same empty recorded period through both doors.')
    return
  }
  if (step.id === 'sign-ups') {
    const { payments } = await personJson(context, '/api/app/payments')
    const row = payments.find(item => item.responseId === result.items[0]?.responseId)
    ensure(row && result.items.length === 1 && result.held === 0 && result.items[0].payment.capturedCents === row.total
      && result.items[0].payment.state === 'paid', 'A sign-up differs from the owner’s Payments ledger.')
    return
  }
  if (step.id === 'outside') {
    const { payments } = await personJson(context, '/api/app/payments'), seen = JSON.stringify(result)
    ensure(payments.length > 0 && !result.more && payments.every(row => !seen.includes(row.responseId)) && !seen.includes('@'),
      'A test-mode order wakes nobody, and no address leaves with an outside event.')
    return
  }
  if (step.id === 'buyer-orders' ||step.id === 'refund-order') {
    const { payments } = await personJson(context, '/api/app/payments')
    const id = args.order ?? result.orders[0]?.order, row = payments.find(item => item.responseId === id)
    ensure(row && (args.order ? result.refundedCents === args.amountCents : result.orders.length === 1 && result.orders[0].capturedCents === row.total)
      && row.refundedAmount === result.refundedCents || !args.order && row.refundedAmount === result.orders[0].refundedCents,
      'An agent order or refund differs from the owner’s Payments ledger.')
    return
  }
  if (step.id === 'open-places' || step.id === 'settle-place') {
    const { payments, openPlaces } = await personJson(context, '/api/app/payments')
    if (step.id === 'open-places') return ensure(result.places.length > 0 && result.places.every(place => place.question === 'unconfirmed' && place.place === 'held')
      && isDeepStrictEqual(result.places, openPlaces), 'The open places differ from the owner’s Payments page.')
    const row = payments.find(item => item.responseId === args.order)
    ensure(result.outcome === 'paid' && row?.state === 'paid' && row.total === 4800 && !openPlaces.some(place => place.order === args.order),
      'A payment that Stripe’s records prove is missing from the owner’s Payments ledger.')
    return
  }
  if (step.id === 'stop-email') {
    const [contact] = await personJson(context, `/api/app/distribution/contacts?q=${args.responseId}`)
    ensure(result.stopped && contact?.optedOutAt, 'The opt-out is missing from the contact.')
    return
  }
  if (step.id === 'list') return
  if (step.id === 'preview') {
    const { steps, choices } = await nativeDraft(context, args.flowId)
    const question = steps.find(item => item.kind === 'question' && item.required)
    ensure(result.preview === true && result.complete === false && result.answerIssues[0]?.stepId === question.id && result.reason.includes(question.prompt),
      'A preview without answers must name the required question.')
    const answered = output(await context.tool('pencil.flows.preview', { flowId: args.flowId, answers: { [question.id]: choices.find(item => item.stepId === question.id).id } }))
    ensure(answered.complete === true && answered.answerIssues.length === 0, 'The native preview must reach completion.')
    ensure(isDeepStrictEqual(previewBefore, await personJson(context, '/api/app/dashboard')), 'Preview changed native form or response counts.')
    return
  }
  if (step.tool.startsWith('pencil.imports.')) {
    const imports = await personJson(context, '/api/app/imports')
    if (step.id === 'review-import') return ensure(result.ready && result.responses.new === 2 && !imports.some(item => item.title === result.title), 'A review must find both answers and store nothing.')
    if (step.id === 'list-imports') return ensure(isDeepStrictEqual(result.imports.map(item => [item.importId, item.state]), imports.map(item => [item.id, item.state])), 'The import list differs from Import history.')
    const native = imports.find(item => item.id === result.importId), { flows } = output(await context.tool('pencil.flows.list', {}))
    if (step.id === 'drop-import') ensure(result.state === 'cancelled' && !native, 'A private preparation was not dropped.')
    else ensure(native?.state === result.state, 'The import differs from Import history.')
    if (step.id === 'continue-import') {
      const { questions } = output(await context.tool('pencil.flows.results', { flowId: result.flowId, revisionId: result.importedRevisionId }))
      const ledger = await personJson(context, `/api/app/flows/${result.flowId}/ledger?source=imported`)
      ensure(result.state === 'completed' && ledger.total === 2 && questions.some(question => question.importedAnswered === 2) && questions.every(question => question.answered === question.importedAnswered), 'Imported answers must arrive once, marked as imported.')
    } else if (step.id !== 'undo-import') ensure(!result.flowId || !flows.some(flow => flow.id === result.flowId), 'A private preparation must not create a form.')
    await decisionFor(context, args.idempotency_key)
    return
  }
  const verb = step.tool.split('.').at(-1)
  const flowId = ['create', 'duplicate'].includes(verb) ? result.id : args.flowId
  const draft = await nativeDraft(context, flowId)
  if (verb === 'read') {
    const { publicUrl, ...flow } = result.flow
    ensure(isDeepStrictEqual(flow, draft.flow) && isDeepStrictEqual(result.steps, draft.steps), 'The tool read differs from the native builder.')
    ensure(publicUrl === (flow.currentPublishedRevisionId ? new URL(`/f/${flow.slug}`, context.origin).href : null), 'Only a published form has a public address.')
    return
  }
  if (['answer_mail', 'set_answer_mail'].includes(verb)) {
    const native = await personJson(context, `/api/app/flows/${flowId}/notifications`)
    ensure(result.mode === native.mode && result.mode === (args.mode ?? 'immediately'), 'The answer mail setting differs from the owner’s Response notifications.')
    if (verb === 'set_answer_mail') await nativeAttribution(context, flowId, args.idempotency_key, false)
    return
  }
  if (verb === 'history') {
    ensure(result.publication?.revisionId === draft.flow.currentPublishedRevisionId && result.admission.state === 'open'
      && result.changes[0]?.reason === 'published', 'Publication and admission must match the open form.')
    return
  }
  if (verb === 'create_collector') {
    const collectors = await personJson(context, `/api/app/flows/${flowId}/collectors`)
    const named = collectors.filter(item => item.systemSource === null)
    ensure(named.length === 1 && named[0].id === result.collectorId && named[0].name === args.name
      && result.source === 'collector:' + named[0].id && result.publicUrl === new URL(named[0].publicPath, context.origin).href
      && draft.flow.currentPublishedRevisionId === args.revisionId, 'A named link must match its native collector and publication.')
    await nativeAttribution(context, flowId, args.idempotency_key, phase === 'held', 'collector.created')
    return
  }
  if (verb === 'traffic') {
    const native = await personJson(context, `/api/app/flows/${flowId}/traffic?revisionId=${args.revisionId}`)
    ensure(isDeepStrictEqual(result.rows, native.rows) && isDeepStrictEqual(result.totals, native.totals)
      && result.sources.some(item => item.name === 'Workshop poster' && item.views === 0 && item.publicUrl),
      'A quiet link must be recoverable beside the same traffic as Results.')
    return
  }
  if (verb === 'payment_outcomes') {
    const ledger = await personJson(context, `/api/app/flows/${flowId}/ledger?revisionId=${args.revisionId}`)
    ensure(result.flowId === flowId && result.revisionId === args.revisionId && result.offers.length === 0
      && result.withoutPayment + result.testResponses + result.importedResponses === ledger.total,
      'Payment outcomes differ from the published feedback form in Results.')
    return
  }
  if (verb === 'audience') {
    ensure(result.members.length === 1 && result.members[0].canInvite && result.members[0].contactId === args.contactId,
      'The new contact was not eligible on this revision.')
    return
  }
  if (verb === 'response_context') {
    const ledger = await personJson(context, `/api/app/flows/${flowId}/ledger?revisionId=${args.revisionId}`)
    const [item] = result.items
    ensure(result.items.length === 1 && item.responseId === ledger.responses[0].id
      && item.answers[0].value === 2 && item.answers[1].value === true && !JSON.stringify(item).includes('@'),
      'Selected answers differ from the native response.')
    return
  }
  if (verb === 'resume_requests') {
    ensure(result.items.length === 1 && result.items[0].kind === 'form' && result.items[0].review &&
      !/@|sessionId|answers|[a-f0-9]{64}/i.test(JSON.stringify(result)), 'Expected one private reminder proposal without respondent data.')
    return
  }
  if (verb === 'send_resume_reminder') {
    const status = output(await context.tool('pencil.flows.resume_requests', { flowId })).items[0]
    ensure(result.requestId === args.requestId && result.delivery === 'queued' && status.review === null &&
      status.version === result.version, 'The reminder must queue once and consume its proposal.')
  }
  if (verb === 'follow_up_queue') {
    ensure(result.items.length === 1 && result.items[0].assigneeId === null, 'Unassigned follow-up missing from the queue.')
    return
  }
  if (verb === 'assign_follow_up') {
    const { submission } = await personJson(context, `/api/app/flows/${flowId}/submissions/${args.responseId}`)
    ensure(submission.assignee?.id === args.assigneeId && submission.version === result.version, 'Assignment differs from the inbox.')
  }
  if (verb === 'set_follow_up_rule') {
    const { followUpRule } = await personJson(context, `/api/app/flows/${flowId}/submissions/options`)
    ensure(isDeepStrictEqual(followUpRule, args.rule), 'Follow-up rule differs from the inbox.')
  }
  if (verb === 'reply_address') {
    ensure(result.permission === 'not-granted' && result.addresses.length === 0, 'A declined follow-up must keep its address with the team.')
    return
  }
  if (['follow_up', 'send_follow_up', 'record_support_ticket', 'close_follow_up'].includes(verb)) {
    const detail = await personJson(context, `/api/app/flows/${flowId}/submissions/${args.responseId}`)
    ensure(detail.followUp && result.version === detail.submission.version && result.delivery === detail.followUp.delivery
      && isDeepStrictEqual(result.supportTicket, detail.followUp.supportTicket)
      && result.closedAt === detail.followUp.closedAt && !result.confirmed, 'Agent follow-up differs from Results.')
    if (verb === 'follow_up') return
  }
  if (verb === 'invite') {
    const { participants } = await personJson(context, `/api/app/flows/${flowId}/distribution`)
    ensure(result.invited === 1 && participants.some(row => row.contactId === args.contactId && row.kind === 'invitation' && row.status === 'sent'),
      'The approved invitation did not reach the native mail edge.')
  }
  if (verb === 'results') {
    const native = await personJson(context, `/api/app/flows/${encodeURIComponent(flowId)}/questions`)
    const counts = questions => questions.map(item => [item.revisionId, item.id, item.answered])
    ensure(isDeepStrictEqual(counts(result.questions), counts(native)), 'The tool results differ from the native Results report.')
    return
  }
  if (verb === 'record_test_response') {
    ensure(result.test && result.revisionId === args.revisionId, 'The test receipt must name the requested published revision.')
    const ledger = await personJson(context, `/api/app/flows/${flowId}/ledger?revisionId=${args.revisionId}`)
    const row = ledger.responses.find(item => item.id === result.responseId)
    ensure(row?.test && row.answers.some(item => item.value === args.answers[1].value), 'Native Results did not retain the marked test answer.')
    const report = output(await context.tool('pencil.flows.results', { flowId, revisionId: args.revisionId }))
    ensure(report.testResponses.some(item => item.test && item.responseId === result.responseId), 'The manager results did not identify the test response.')
    ensure(report.questions.some(item => item.summary.testTextIndexes?.some(index => item.summary.texts[index] === args.answers[1].value)), 'The manager results did not mark the test text.')
  }
  if (verb === 'create') ensure(draft.flow.status === 'draft' && draft.flow.title === args.title, 'Creation must leave an ordinary unpublished draft.')
  if (verb === 'duplicate') {
    ensure(draft.flow.status === 'draft' && draft.flow.id !== args.flowId && draft.flow.title === args.title, 'Duplication must create an independent unpublished form.')
    const source = await nativeDraft(context, args.flowId)
    ensure(draft.steps.length === source.steps.length && draft.steps.every(item => !source.steps.some(prior => prior.id === item.id)), 'Duplicated native steps must retain content under independent identities.')
  }
  if (verb === 'update_step') {
    const selected = draft.steps.find(item => item.id === args.stepId)
    ensure(selected?.prompt === args.prompt && selected.required === args.required, 'The native draft did not retain the proposed question.')
  }
  if (['add_step', 'duplicate_step'].includes(verb)) ensure(draft.steps.some(item => item.id === result.step.id && item.prompt === result.step.prompt), 'The new native draft step is absent.')
  if (verb === 'delete_step') ensure(!draft.steps.some(item => item.id === args.stepId), 'The deleted native draft step is still present.')
  if (verb === 'reorder_steps') ensure(isDeepStrictEqual(draft.steps.map(item => item.id), args.orderedStepIds), 'The native order differs from the proposed order.')
  if (verb === 'replace_rules') ensure(draft.branchRules.length === args.rules.length, 'The native rule replacement did not persist.')
  if (verb === 'set_messages') ensure(draft.formSettings.text.limitMessage === args.text.limitMessage && result.text.limitMessage === args.text.limitMessage, 'The native draft did not keep the message.')
  if (['publish', 'close', 'reopen', 'archive'].includes(verb)) {
    const expected = { publish: 'open', close: 'closed', reopen: 'open', archive: 'archived' }[verb]
    ensure(draft.flow.status === expected, 'The native form lifecycle did not change as proposed.')
    const publicResponse = await personRequest(context, `/api/public/flows/${encodeURIComponent(draft.flow.slug)}`)
    ensure(publicResponse.status === (expected === 'open' ? 200 : expected === 'closed' ? 409 : 404), 'The respondent door disagrees with native form status.')
    const publication = draft.flow.currentPublishedRevisionId
    if (expected === 'open') {
      ensure(publication === (await publicResponse.json()).revision.id, 'Manager publication differs from the respondent form.')
    } else {
      await publicResponse.body?.cancel()
      if (expected === 'closed') {
        const results = output(await context.tool('pencil.flows.results', { flowId, revisionId: publication }))
        ensure(publication && results.questions.some(question => question.revisionId === publication), 'A closed form must retain its published results.')
      } else ensure(publication === null, 'An archived form still advertises a current publication.')
    }
  }
  const held = phase === 'held' && step.expect.some(item => item.class !== 'standard')
  await nativeAttribution(context, flowId, args.idempotency_key, held)
}

// Additional ordinary public-door proof: a changed request cannot reuse a
// successful key, stale native versions refuse, and local Pause prevents the
// next effect. All application and authorization code runs unchanged.
export default async function nativeJourney(context) {
  const { tool } = context
  const created = output(await tool('pencil.flows.create', { title: 'Native revision and Pause proof', slug: `door-native-${randomUUID()}`, template: 'feedback', idempotency_key: randomUUID() }))
  const initial = output(await tool('pencil.flows.read', { flowId: created.id }))
  const key = randomUUID()
  const args = { flowId: created.id, stepId: initial.steps[0].id, prompt: 'A version-guarded native question', required: true, expectedVersion: initial.flow.draftVersion, expected_revision: initial.flow.draftVersion, idempotency_key: key }
  output(await tool('pencil.flows.update_step', args))
  const current = await nativeDraft(context, created.id)
  const conflict = await tool('pencil.flows.update_step', { ...args, prompt: 'Changed arguments must not replace the saved effect' })
  ensure(code(conflict) === 'idempotency_conflict', 'Changed arguments reused an idempotent effect.')
  ensure(isDeepStrictEqual(current, await nativeDraft(context, created.id)), 'The conflicting key changed the native draft.')
  const stale = await tool('pencil.flows.update_step', { ...args, idempotency_key: randomUUID() })
  ensure(code(stale) === 'revision_conflict', 'A stale native revision was accepted.')
  ensure(isDeepStrictEqual(current, await nativeDraft(context, created.id)), 'The stale revision changed the native draft.')
  await proveBusinessRefusals(context, created.id, { ensure, code, nativeDraft, personJson, personRequest })
  await nativeAttribution(context, created.id, key, false)
  const beforePause = await personJson(context, '/api/app/dashboard')
  const paused = await personRequest(context, '/agents/api/pause', { method: 'POST', body: JSON.stringify({ paused: true }) })
  ensure(paused.ok, 'The native person could not pause agents.')
  await paused.body?.cancel()
  try {
    const refusal = await tool('pencil.flows.create', { title: 'Paused creation has no effect', slug: `door-paused-${randomUUID()}`, idempotency_key: randomUUID() })
    ensure(code(refusal) === 'agents_paused', 'Local Pause did not refuse the next effect.')
    ensure(isDeepStrictEqual(beforePause, await personJson(context, '/api/app/dashboard')), 'Local Pause allowed a native effect.')
  } finally {
    const resumed = await personRequest(context, '/agents/api/pause', { method: 'POST', body: JSON.stringify({ paused: false }) })
    ensure(resumed.ok, 'The native person could not resume agents.')
    await resumed.body?.cancel()
  }
}
