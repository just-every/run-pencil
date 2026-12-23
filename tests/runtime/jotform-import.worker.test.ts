import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { contract } from '../../src/test/contract'
import { jotformDefinition, jotformLate, jotformSubmissions } from '../fixtures/form-import/jotform'
import { googleHttp } from './google-import-http'
import { allStoredData } from './import-privacy-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))
const source = 'jotform' as const
const stored = async (flowId: string) => (await env.DB.prepare("SELECT s.prompt,a.value_json value,r.completed_at at FROM response_answers a JOIN responses r ON r.id=a.response_id JOIN flow_steps s ON s.revision_id=r.revision_id AND s.stable_id=a.step_id WHERE r.flow_id=? ORDER BY r.completed_at,s.position").bind(flowId).all<{ prompt: string; value: string; at: string }>()).results

contract(['IMPORT-006', 'IMPORT-001', 'IMPORT-002', 'IMPORT-003', 'IMPORT-004'], 'a Jotform form and its submissions move in from the API answers, a later export adds only new ones, and nothing left behind goes unsaid', async () => {
  const owner = await googleHttp(), files = { source, definition: jotformDefinition(), csv: jotformSubmissions() }
  const review = await owner.review(files)
  expect(review.rowErrors).toEqual([])
  expect(review.title).toBe('Summer sign-up 2027')
  // Questions keep the order people meet them, not the order of their numbers.
  expect(review.questions.map(step => [step.prompt, step.questionType, step.required])).toEqual([
    ['Parent & guardian', 'short_text', true], ['E-mail', 'email', true], ['Phone', 'short_text', false], ['Date of birth', 'date', false],
    ['Course', 'dropdown', true], ['Allergies', 'long_text', false], ['How did you hear about us?', 'multiple_choice', false]])
  expect(review.responseCount).toBe(2)
  const left = Object.fromEntries(review.report.filter(item => item.location.startsWith('/jotform/')).map(item => [item.label, item.change]))
  expect(left).toEqual({ 'Medical form': 'Question and 1 answers left at Jotform', Deposit: 'Question and 1 answers left at Jotform', 'Summer sign-up 2027': 'Conditions, calculations, emails and connections left at Jotform',
    'Submission times': 'Read as US Eastern time', Trash: '1 submissions in Jotform’s trash left out', 'Staff notes': '1 notes left at Jotform' })

  const { job: moved } = await owner.commit(files, review)
  const answers = await stored(review.flowId)
  // Jotform gives US Eastern time: 08:05 is 12:05 UTC in July and 13:05 UTC in January.
  expect([...new Set(answers.map(row => row.at))]).toEqual(['2026-07-11T12:05:00.000Z', '2027-01-11T13:05:00.000Z'])
  const zoe = Object.fromEntries(answers.filter(row => row.at.startsWith('2027')).map(row => [row.prompt, JSON.parse(row.value)])), choices = (prompt: string) => review.questions.find(step => step.prompt === prompt)!.choices
  expect(zoe).toMatchObject({ 'Parent & guardian': 'Zoë Ångström', Phone: '(802) 555-0147', 'Date of birth': '2018-04-09', Allergies: 'Peanuts,\nand "bees"', Course: choices('Course')[1].id,
    'How did you hear about us?': { choiceIds: [choices('How did you hear about us?')[0].id, expect.any(String)], otherText: 'My boss, at work' } })
  expect(await allStoredData()).not.toMatch(/192\.0\.2\.44|test@example\.test|jotform\.com\/uploads/)

  // The old form kept collecting. Its next export adds one family, and the same files again add nobody.
  const later = { ...files, csv: jotformSubmissions(jotformLate) }, second = await owner.review(later)
  expect(second).toMatchObject({ flowId: review.flowId, joins: review.flowId, responseCount: 1, alreadyHere: 2 })
  const { job: added } = await owner.commit(later, second)
  expect(await owner.review(later)).toMatchObject({ alreadyImported: true })
  for (const job of [added, moved]) { const undo = await owner.call(`/api/app/imports/${job.id}/undo`, {}); expect(undo.status).toBe(200); await owner.finish(await undo.json(), 'undone') }
  expect(await stored(review.flowId)).toEqual([])
})

contract(['IMPORT-006', 'IMPORT-002'], 'a Jotform payment can come along as text, and an option taken off the form or another form’s submissions stop the import by name', async () => {
  const owner = await googleHttp()
  const asText = await owner.review({ source, csv: jotformSubmissions(), definition: jotformDefinition(all => { all[11].type = 'long_text' }) })
  expect(asText.answered![asText.questions.find(step => step.prompt === 'Deposit')!.id]).toBe(1)
  const withdrawn = await owner.review({ source, csv: jotformSubmissions(), definition: jotformDefinition(all => { all[8].options = 'Pottery' }) })
  expect(withdrawn.rowErrors).toEqual([expect.objectContaining({ column: 'Course', message: expect.stringContaining('options in a Jotform one') })])
  for (const change of [{ csv: jotformSubmissions({ ...jotformLate, form_id: '9' }) }, { definition: '{"questions":{}}' }, { csv: '{"responseCode":401,"message":"You are not authorized"}' }]) {
    expect((await owner.call('/api/app/imports/review', { source, definition: jotformDefinition(), csv: jotformSubmissions(), ...change })).status).toBe(400)
  }
})
