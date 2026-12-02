import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import { quoteCsv } from '../fixtures/form-import/google-fixture'
import { googleHttp } from './google-import-http'
import type { GoogleQuestion, ImportInput } from '../../src/core/features/importing/model'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

function source(type: GoogleQuestion['type'], cells: string[]): ImportInput {
  return {
    source: 'google-forms', definition: '',
    csv: quoteCsv([['Timestamp', 'Value'], ...cells.map((cell, i) => [`4/23/2026 11:22:${String(i).padStart(2, '0')}`, cell])]),
    google: { timeZone: 'UTC', dateOrder: 'MDY', questions: [{ sourceId: 'csv:1', type }] },
  }
}

async function rejectLossAndCheckStored(type: GoogleQuestion['type'], invalid: string[], valid: string[], expected: unknown[]) {
  const f = await googleHttp()
  const input = source(type, [...invalid, ...valid])
  const reviewed = await f.review(input)
  expect(reviewed.rowErrors.map(({ row, column }) => ({ row, column }))).toEqual(invalid.map((_, i) => ({ row: i + 2, column: 'Value' })))
  expect(reviewed.responseCount).toBe(valid.length)
  const refused = await f.call('/api/app/imports/commit', {
    ...input, columns: reviewed.columns, plannedAt: reviewed.plannedAt, fingerprint: reviewed.fingerprint, acknowledged: true,
  })
  expect(refused.status).toBe(400)
  expect(await (await f.call('/api/app/imports')).json()).toEqual([])

  const { report } = await f.commit(source(type, valid))
  const rows = await env.DB.prepare('SELECT a.value_json FROM response_answers a JOIN responses r ON r.id=a.response_id WHERE r.flow_id=? ORDER BY r.completed_at').bind(report.flowId).all<{ value_json: string }>()
  expect(rows.results.map(row => JSON.parse(row.value_json))).toEqual(expected)
}

contract('IMPORT-002', 'Google numeric answers that lose source precision block commit, while exact amounts survive', async () => {
  await rejectLossAndCheckStored('number', ['9007199254740993', '1000000000000000100', '117.000000000000001', '0.' + '0'.repeat(330) + '1'],
    ['00112.3400', '.005', '0.0000000125', '-100.20', '9007199254740992'], [112.34, 0.005, 0.0000000125, -100.2, 9007199254740992])
})

contract('IMPORT-002', 'Google date answers with a truncated year block commit without guessing a century', async () => {
  await rejectLossAndCheckStored('date', ['4/23/26'], ['4/23/2026', '2020-02-29'], ['2026-04-23', '2020-02-29'])
})
