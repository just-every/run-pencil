import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { moveGoogleForms } from '../../scripts/google-forms-move-in.mjs'
import { parseCsv } from '../../src/core/features/importing/csv'
import type { ImportReview } from '../../src/core/features/importing/model'
import type { Ledger } from '../../src/core/app/api'
import { signInEmptyWorkspace } from './authoring-helpers'
import { appHeaders } from './api-headers'
import { expect, test } from './fixtures'

const directory = join(process.cwd(), 'tests/fixtures/google-forms-move-in')
const source = (form: string, suffix: string) => readFile(join(directory, form + suffix), 'utf8')

test('the company agent reconciles two Google Forms exports and keeps response history private', async ({ page, browser }) => {
  test.setTimeout(180_000)
  await signInEmptyWorkspace(page)
  const origin = appHeaders.Origin
  const get = async <T,>(path: string): Promise<T> => {
    const response = await page.request.get(path)
    expect(response.ok(), path).toBe(true)
    return response.json()
  }
  const originalOperators = await get('/api/app/operators')
  const cases = [
    { name: 'delivery', timeZone: 'America/New_York', counts: [320, 320, 320, 320, 320, 240, 256, 38], lost: 0, questions: [5, 7], choices: 3,
      samples: [
        { row: 4, search: 'Amina said the handover', utc: '2025-10-29T19:37:10.000Z' },
        { row: 19, search: 'Northline parcel 017', utc: '2025-10-30T17:19:10.000Z', matches: 2 },
        { row: 57, search: 'Northline parcel 056', utc: '2025-11-02T08:16:10.000Z' },
      ] },
    { name: 'winter', timeZone: 'Asia/Kathmandu', counts: [48, 48, 48, 37, 12], lost: 12, questions: [2, 3], choices: 4,
      samples: [
        { row: 2, search: 'Luis wrote', utc: '2025-02-03T03:24:13.000Z' },
        { row: 3, search: 'Amina received the wrong size', utc: '2025-02-03T13:24:13.000Z' },
      ] },
  ]
  let publicDraft: { flowId: string; title: string } | undefined
  let closedFlowId: string | undefined

  for (const fixture of cases) {
    const definition = await source(fixture.name, '.forms.json')
    const csv = await source(fixture.name, '.responses.csv')
    const mapping = JSON.parse(await source(fixture.name, '.mapping.json'))
    const { rows, errors } = parseCsv(csv)
    expect(errors).toEqual([])
    expect(rows[0].map((_, index) => rows.slice(1).filter(row => row[index] !== '').length)).toEqual(fixture.counts)

    const events: { stage: string; [key: string]: unknown }[] = []
    const input = { origin, definition, csv, google: { questions: mapping.questions, dateOrder: 'MDY', timeZone: fixture.timeZone }, columns: mapping.columns,
      report: (event: typeof events[number]) => events.push(event) }
    const historyBefore = await get('/api/app/imports')
    const review: ImportReview = await moveGoogleForms(page.request, input)
    expect(review.rowErrors).toEqual([])
    expect(review.google?.inventory.rows).toBe(fixture.counts[0])
    expect(await get('/api/app/imports')).toEqual(historyBefore)
    await expect(moveGoogleForms(page.request, { ...input, plannedAt: review.plannedAt, approval: '0'.repeat(64) })).rejects.toThrow('Approval does not match')
    expect(await get('/api/app/imports')).toEqual(historyBefore)

    const receipt = await moveGoogleForms(page.request, { ...input, plannedAt: review.plannedAt, approval: review.fingerprint })
    expect(receipt).toMatchObject({ stage: 'receipt', replay: false, reconciled: true, counts: {
      forms: { in: 1, carried: 1 }, responses: { in: fixture.counts[0], carried: fixture.counts[0] },
      draftQuestions: { carried: fixture.questions[0] }, historicalQuestions: { carried: fixture.questions[1] }, choices: { carried: fixture.choices },
      columns: fixture.counts.map((count, column) => ({ column, in: count, carried: fixture.lost && column === 4 ? 0 : count, reportedNotCarried: fixture.lost && column === 4 ? fixture.lost : 0 })),
    } })
    if (fixture.lost) expect(receipt.counts.columns[4].reason).toMatch(/File-upload/)
    const historyAfter = await get('/api/app/imports')
    const replay = await moveGoogleForms(page.request, input)
    expect(replay).toEqual({ ...receipt, replay: true })
    expect(await get('/api/app/imports')).toEqual(historyAfter)
    expect(events.filter(event => event.stage === 'job').at(-1)).toMatchObject({ state: 'completed', total: fixture.counts[0] + 1 })
    if (!fixture.lost) {
      await expect(moveGoogleForms(page.request, { ...input, columns: { 3: '00000067', 4: '00000066' } })).rejects.toThrow('different mapping')
      expect(await get('/api/app/imports')).toEqual(historyAfter)
      const duplicate = await get<Ledger>(`/api/app/flows/${review.flowId}/ledger?source=imported&search=Northline%20parcel%20017`)
      expect(duplicate.total).toBe(2)
      expect(duplicate.responses[0].id).not.toBe(duplicate.responses[1].id)
      expect(duplicate.responses[0].completedAt).toBe(duplicate.responses[1].completedAt)
      expect(duplicate.responses[0].answers).toEqual(duplicate.responses[1].answers)
      publicDraft = { flowId: review.flowId, title: review.title }
    } else {
      closedFlowId = review.flowId
    }

    await page.goto(`/app/flows/${review.flowId}/results`)
    await expect(page.getByText(`0 live · ${fixture.counts[0]} imported`, { exact: true })).toBeVisible()
    const ledger = page.getByRole('region', { name: 'Response ledger' })
    for (const { row, search, utc, matches = 1 } of fixture.samples) {
      const data = await get<Ledger>(`/api/app/flows/${review.flowId}/ledger?source=imported&search=${encodeURIComponent(search)}`)
      expect(data.total).toBe(matches)
      const id = `i_${createHash('sha256').update(`${review.flowId}:response-${row}`).digest('hex').slice(0, 28)}`
      const record = data.responses.find(response => response.id === id)!
      expect(record).toMatchObject({ source: 'imported', startedAt: null, completedAt: utc })
      expect(record.participant).toBeUndefined()
      expect(record.verifiedEmail).toBeUndefined()
      await ledger.getByRole('searchbox', { name: 'Search responses' }).fill(search)
      const visibleRows = ledger.locator('.ledger-row').filter({ hasText: search })
      await expect(visibleRows).toHaveCount(matches)
      await expect(ledger.getByText(`${matches} matching completed responses`, { exact: false })).toBeVisible()
      const visibleRow = visibleRows.nth(data.responses.indexOf(record))
      await visibleRow.getByRole('button', { name: 'View answers', exact: true }).click()
      await expect(visibleRow.getByText('Anonymous response', { exact: true })).toBeVisible()
      const expected = new Map(review.columns.filter(({ target }) => !['skip', 'submittedAt'].includes(target))
        .map(({ column, target }) => [target, rows[row - 1][column]]))
      expect(record.answers).toHaveLength([...expected.values()].filter(Boolean).length)
      for (const answer of record.answers) {
        const cell = expected.get(answer.stepId)
        expect(cell).toBeTruthy()
        if (answer.questionType === 'date') {
          const [month, day, year] = cell!.split('/')
          expect(answer.value).toBe(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`)
        } else if (answer.questionType === 'multiple_choice') {
          expect(answer.displayValue).toBe(cell!.replaceAll(', ', '\n'))
        } else {
          expect(answer.displayValue).toBe(cell)
        }
        await expect(visibleRow.locator('.ledger-answer dd').filter({ hasText: answer.displayValue })).toHaveCount(1)
      }
      for (const [stepId, cell] of expected) if (!cell) expect(record.omittedQuestions).toContainEqual(expect.objectContaining({ stepId }))
      expect(await ledger.innerText()).not.toContain('drive.google.com')
    }
  }

  expect(await get('/api/app/operators')).toEqual(originalOperators)
  const flowPath = `/api/app/flows/${publicDraft!.flowId}`
  const draft = await get<{ flow: { slug: string; draftVersion: number }; steps: { kind: string; prompt: string }[] }>(`${flowPath}/draft`)
  expect(draft.steps.filter(step => step.kind === 'question').map(step => step.prompt)).toEqual(['Feedback on delivery', 'Site', 'Site', 'Follow-up channels', 'Handover date'])
  const closed = await get<{ flow: { slug: string } }>(`/api/app/flows/${closedFlowId!}/draft`)
  const published = await page.request.post(`${flowPath}/publish`, { data: { expectedVersion: draft.flow.draftVersion }, headers: appHeaders })
  expect(published.ok()).toBe(true)
  const customer = await browser.newContext({ baseURL: origin })
  try {
    expect((await customer.request.get(`/api/public/flows/${closed.flow.slug}`)).status()).toBe(404)
    expect((await customer.request.get(`${flowPath}/ledger`)).status()).toBe(401)
    const form = await (await customer.request.get(`/api/public/flows/${draft.flow.slug}`)).json()
    expect(form.flow.title).toBe(publicDraft!.title)
    const definition = JSON.parse(await source('delivery', '.forms.json'))
    expect(form.steps.filter((step: { kind: string }) => step.kind === 'question')).toMatchObject(definition.items.map((item: { title: string; description?: string; questionItem: { question: { required?: boolean } } }) => ({
      prompt: item.title, helperText: item.description ?? null, required: item.questionItem.question.required ?? false,
    })))
    expect(form.choices.map((option: { label: string }) => option.label)).toEqual(['Email', 'Telephone', 'In person'])
    const respondent = await customer.newPage()
    await respondent.goto(`/f/${draft.flow.slug}`)
    await expect(respondent.getByRole('heading', { name: 'Feedback on delivery', exact: true })).toBeVisible()
    await expect(respondent.getByText('Tell us what worked and what we should change.')).toBeVisible()
    await expect(respondent.getByRole('textbox', { name: 'Feedback on delivery' })).toBeVisible()
    expect(await respondent.locator('body').innerText()).not.toMatch(/Previous pickup point|example.com|Sign in/)
  } finally {
    await customer.close()
  }
})
