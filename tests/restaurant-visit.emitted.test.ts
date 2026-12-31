import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import manifest from '../seed.json' with { type: 'json' }
import { accessToken } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import type { BuilderDraft, Ledger } from '../src/core/app/api'
import { contract } from '../src/test/contract'
import { httpExport } from './helpers/report-download'
import { signedWorker } from './helpers/signed-worker'

contract(['FLOW-007', 'FLOW-020', 'RESP-004', 'LEDG-001', 'LEDG-004'], 'Restaurant visit distinguishes a changed path from an unanswered follow-up', async () => {
  const worker = await signedWorker(async () => { throw new Error('Unexpected outbound request') }, 'none')
  const { api, door } = worker
  try {
    const slug = 'restaurant-visit'
    const { id: flowId } = await api('/api/app/flows', { title: 'Restaurant visit', slug, template: 'customer-5' })
    const root = '/api/app/flows/' + flowId, form = '/api/public/flows/' + slug
    const draft = (): Promise<BuilderDraft> => api(root + '/draft')
    const { flow, steps: [visit, improve, keep], choices: [positive, attention] } = await draft()
    await api(root + '/draft/preview', { answers: { [visit.id]: attention.id, [improve.id]: 'Preview only' } })
    const { revision } = await api(root + '/publish', { expectedVersion: flow.draftVersion })
    const start = () => api(form + '/sessions', { source: 'direct', deviceClass: 'mobile' })
    const original = await start(), changed = await start(), skipped = await start()
    const { sessionId, sessionToken } = changed
    const advance = (stepId: string) => api(form + '/sessions/advance', { sessionId, sessionToken, stepId })
    await advance(improve.id)
    await advance(keep.id)
    await new Promise(resolve => setTimeout(resolve, manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000))
    const submit = async ({ sessionId, sessionToken, loadTime }: typeof changed, answers: unknown[]) => {
      const receipt = await api(form + '/responses', { sessionId, sessionToken, loadTime, answers, idempotencyKey: randomUUID() })
      expect(receipt.disposition).toBe('released')
      return receipt.responseId
    }
    const needs = { stepId: visit.id, value: attention.id }
    const first = await submit(original, [needs, { stepId: improve.id, value: 'Fix the heater' }])
    // Even a client that sends the stale text after Back cannot make it a request.
    const second = await submit(changed, [{ stepId: visit.id, value: positive.id },
      { stepId: improve.id, value: 'Cancel the terrace booking' }, { stepId: keep.id, value: 'Keep the rolls' }])
    const third = await submit(skipped, [needs])
    // Reverse the rule for later visitors. The earlier blanks must still follow the original rule.
    await api(root + '/draft/branches', { expectedVersion: (await draft()).flow.draftVersion, rules: [
      { sourceStepId: visit.id, predicateKind: 'equals', expectedValue: attention.id, destinationStepId: keep.id, position: 0 },
    ] }, 'PUT')
    const later = await api(root + '/publish', { expectedVersion: (await draft()).flow.draftVersion })
    expect(later.revision.id).not.toBe(revision.id)
    const ledger: Ledger = await api(root + '/ledger')
    expect((await api(root + '/ledger?search=terrace')).total).toBe(0)
    expect(await api(root + '/ledger?search=heater')).toMatchObject({ total: 1, responses: [{ id: first }] })
    expect(await api(root + '/ledger?search=rolls')).toMatchObject({ total: 1, responses: [{ id: second }] })
    const exported = await httpExport(path => door.personRequest(path), root + '/responses/export')
    const questionIds = [visit.id, improve.id, keep.id]
    const read = await door.tool('pencil.flows.response_context', { flowId, revisionId: revision.id, questionIds },
      { token: await accessToken(door, { scope: 'pencil.responses.read' }) })
    expect(errorCode(read)).toBeNull()
    const items: Array<{ responseId: string; answers: unknown[] }> = read.result.structuredContent.items
    for (const report of [ledger, exported, items]) expect(JSON.stringify(report)).not.toMatch(/Preview only|Cancel the terrace booking/)
    expect(ledger.total).toBe(3)
    expect(exported.responses).toHaveLength(3)
    expect(items).toHaveLength(3)
    for (const [id, values, blanks] of [
      [second, [positive.id, null, 'Keep the rolls'], []],
      [first, [attention.id, 'Fix the heater', null], []],
      [third, [attention.id, null, null], [improve.id]],
    ] as const) {
      const row = ledger.responses.find(row => row.id === id)!
      const record = exported.responses.find(row => row.id === id)!
      const selected = values.map((value, i) => ({ questionId: questionIds[i], value }))
      expect(row.revisionId).toBe(revision.id)
      expect(record.revisionId).toBe(revision.id)
      expect(items.find(item => item.responseId === id)?.answers).toMatchObject(selected)
      expect(row.answers).toMatchObject(selected.flatMap(({ questionId, value }) => value === null ? [] : [{ stepId: questionId, value }]))
      expect(record.answers.map(a => a.displayValue)).toEqual(row.answers.map(a => a.displayValue))
      // The export inventories the whole revision. Only actual blanks belong in View answers.
      expect(record.omittedQuestions.map(q => q.stepId)).toEqual(questionIds.filter((_, i) => values[i] === null))
      expect(row.omittedQuestions.map(q => q.stepId)).toEqual(blanks)
    }
  } finally {
    await worker.runtime.dispose()
  }
}, 60000)
