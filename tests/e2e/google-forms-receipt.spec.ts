import { moveGoogleForms } from '../../scripts/google-forms-move-in.mjs'
import { signInEmptyWorkspace } from './authoring-helpers'
import { appHeaders } from './api-headers'
import { expect, test } from './fixtures'

test('the move-in receipt identifies the reviewed mapping, refuses stale approval and detects draft changes on replay', async ({ page }) => {
  await signInEmptyWorkspace(page)
  const reports: Record<string, unknown>[] = []
  const input = {
    origin: appHeaders.Origin, csv: 'Timestamp,Comments\n03/04/2025 11:00:00,First response',
    google: { timeZone: 'Europe/London', dateOrder: 'DMY' }, report: (event: Record<string, unknown>) => reports.push(event),
  }
  const move = (changes = {}) => moveGoogleForms(page.request, { ...input, ...changes })
  const history = async () => (await page.request.get('/api/app/imports')).json()
  const before = await history()
  await expect(move({ csv: 'Timestamp,Comments\ninvalid date,First response' })).rejects.toThrow()
  expect.soft(reports.find(event => event.stage === 'review')?.errors).toContainEqual(expect.objectContaining({ row: 2, column: 'Timestamp' }))
  expect(await history()).toEqual(before)
  reports.length = 0

  const review = await move()
  expect.soft(reports[0]).toMatchObject({
    columns: [{ column: 0, target: 'submittedAt' }, { column: 1, sourceId: 'csv:1' }],
    interpretation: { dateOrder: 'DMY', timeZone: 'Europe/London', firstTimestamp: { utc: '2025-04-03T10:00:00.000Z' } },
  })
  const receipt = await move({ plannedAt: review.plannedAt, approval: review.fingerprint })
  expect(receipt.reconciled).toBe(true)
  const after = await history()
  await expect.soft(move({ plannedAt: review.plannedAt, approval: '0'.repeat(64) })).rejects.toThrow()
  expect(await history()).toEqual(after)

  const path = `/api/app/flows/${review.flowId}/draft`
  const draft = await (await page.request.get(path)).json()
  const question = draft.steps.find((step: { kind: string }) => step.kind === 'question')
  const update = await page.request.put(path, { headers: appHeaders, data: {
    expectedVersion: draft.flow.draftVersion, stepId: question.id, prompt: 'Updated by the owner', required: question.required, nextStepId: question.nextStepId,
  } })
  expect(update.ok()).toBe(true)
  reports.length = 0
  await expect.soft(move()).rejects.toThrow()
  expect.soft(reports.find(event => event.stage === 'receipt')).toMatchObject({ jobId: receipt.jobId, replay: true, reconciled: false })
  expect((await (await page.request.get(path)).json()).steps.find((step: { id: string }) => step.id === question.id).prompt).toBe('Updated by the owner')
  expect(await history()).toEqual(after)
})

test('an explicit skip of a protected column can be approved but the column cannot be reassigned', async ({ page }) => {
  await signInEmptyWorkspace(page)
  const input = {
    origin: appHeaders.Origin, csv: 'Timestamp,Comments,IP Address\n03/04/2025 11:00:00,Good,192.0.2.1',
    google: { timeZone: 'UTC', dateOrder: 'DMY' }, report() {},
  }
  await expect(moveGoogleForms(page.request, { ...input, columns: { 2: 'csv:1' } })).rejects.toThrow()
  const columns = { 0: 'submittedAt', 1: 'csv:1', 2: 'skip' }
  const review = await moveGoogleForms(page.request, { ...input, columns })
  const receipt = await moveGoogleForms(page.request, { ...input, columns, approval: review.fingerprint, plannedAt: review.plannedAt })
  expect(receipt).toMatchObject({ reconciled: true, counts: { columns: [
    { in: 1, carried: 1 }, { in: 1, carried: 1 }, { in: 1, carried: 0, reportedNotCarried: 1 },
  ] } })
})
