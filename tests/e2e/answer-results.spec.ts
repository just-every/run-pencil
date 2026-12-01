import { savedReportsJourney } from './saved-reports-journey'
import { operatorDisclosureExposure } from './disclosure-exposure'
import { csvRows } from './export-helpers'
import { appHeaders } from './api-headers'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { operatorEmail } from './auth-identity'
import { contract } from './contract'
import { expect, test, openMailLink } from './fixtures'
import AxeBuilder from '@axe-core/playwright'
import { collectAnswerScenario, collectScoreTrendScenario, type ScenarioCall } from '../results-scenario'
import type { FlowResults } from '../../src/core/app/api'
import { openFilters, clearResponseFilters } from './filter-helpers'
contract(['RSLT-001', 'RSLT-002', 'RSLT-003', 'RSLT-004', 'RSLT-005', 'RSLT-006', 'RSLT-007', 'RSLT-008', 'RSLT-009', 'RSLT-010', 'LEDG-001', 'DATA-002', 'BASE-PUBLIC-003'], 'answers first across every type, an RSLT-006 crosstab states shares and suppression, comparison replaces results and ledger confirms erasure', async ({ page }, info) => {
  test.setTimeout(300000)
  const hydrationErrors:string[]=[]
  page.on('pageerror',error=>{if(/hydrat/i.test(error.message))hydrationErrors.push(error.message)})
  page.on('console',message=>{if(message.type()==='error' && /hydrat/i.test(message.text()))hydrationErrors.push(message.text())})
  const capture = async (name: string) => {
    if (!process.env.PENCIL_CAPTURE_DIR) return
    await mkdir(process.env.PENCIL_CAPTURE_DIR, { recursive: true })
    const path = join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-results-${name}.png`)
    if (name.startsWith('sharing-')) {
      const sharing = page.getByRole('region', { name: 'Opened saved view', exact: true }).locator('.report-sharing')
      await sharing.scrollIntoViewIfNeeded(); await sharing.screenshot({ path }); return
    }
    if (name === 'saved-editor' || name.startsWith('saved-') || name === 'dashboard' || name === 'program-dashboard') {
      const anchor = name === 'saved-editor' ? page.locator('details.saved-reports > summary') : name.startsWith('saved-') ? page.getByRole('region', { name: 'Opened saved view', exact: true }).locator('h2').first() : page.getByText('Arrange a dashboard', { exact: true })
      await anchor.scrollIntoViewIfNeeded(); await page.screenshot({ path })
      if (name === 'saved-editor') {
        await page.getByRole('combobox', { name: 'Row code', exact: true }).first().scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-results-saved-editor-codes.png`) })
      }
    } else await page.screenshot({ path, fullPage: true })
    if (name === 'operator-exposure') await page.locator('section.crosstab').screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-results-exposure-note.png`) })
  }
  await page.setViewportSize(info.project.name === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 })
  const email = operatorEmail()
  await page.goto('/signin'); await page.getByLabel('Operator email').fill(email)
  await page.getByRole('button', { name: /Send.*link/i }).click()
  await openMailLink(page, email)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your flows' })).toBeVisible()
  let serial = 0
  const call: ScenarioCall = async <T,>(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST'): Promise<T> => {
    const response = await page.request.fetch(path, { method, headers: { ...appHeaders, 'CF-Connecting-IP': `198.18.165.${++serial % 250}` }, ...(data === undefined ? {} : { data }) })
    expect(response.status(), path).toBeLessThan(300)
    expect(response.status(), path).toBeGreaterThanOrEqual(200)
    return response.status() === 204 ? undefined as T : await response.json() as T
  }
  const scenario = await collectAnswerScenario(call, `answers-${info.project.name}-${Date.now()}`)
  expect(scenario.questions).toHaveLength(13)
  expect(scenario.questions.every(question => question.answered === 12)).toBe(true)
  await page.goto(`/app/flows/${scenario.flow.id}/results`)
  await page.getByLabel('Published revision').selectOption(scenario.revisionId)
  const answers = page.getByRole('region', { name: 'Answers', exact: true })
  await expect(answers.getByRole('heading', { level: 3 })).toHaveCount(13)
  expect(await answers.boundingBox().then(box => box!.y)).toBeLessThan(await page.getByText('Completion rate', { exact: true }).boundingBox().then(box => box!.y))
  await expect(page.getByText(/AI analysis and external task delivery are unavailable/)).toHaveCount(0)
  expect(await page.locator('.operator-content').innerText()).not.toMatch(/\b[0-9A-HJKMNP-TV-Z]{26}\b/)
  for (const card of await answers.locator('article').all()) {
    const cardWidth = await card.evaluate(element => element.clientWidth - parseFloat(getComputedStyle(element).paddingLeft) - parseFloat(getComputedStyle(element).paddingRight))
    for (const bar of await card.locator('.device-bar').all()) expect((await bar.boundingBox())!.width).toBeGreaterThanOrEqual(cardWidth / 2)
  }
  const text = answers.locator('article').filter({ has: page.getByRole('heading', { name: 'Question long_text', exact: true }) })
  await text.getByRole('searchbox').fill('answer 0'); await expect(text.getByText('Exact retained answer 0', { exact: true })).toBeVisible()
  await text.getByRole('searchbox').fill(''); await text.getByRole('button', { name: 'Show more answers' }).click()
  await expect(text.getByText('Exact retained answer 0', { exact: true })).toBeVisible()
  const choiceCard=(type:string)=>answers.locator('.question-card').filter({has:page.getByRole('heading',{name:`Question ${type}`,exact:true})})
  await expect(choiceCard('multiple_choice').locator('.answer-scope')).toContainText('Multiple select; shares may total more than 100%.')
  await expect(choiceCard('multiple_choice').locator('.answer-bucket strong')).toHaveText(['12 of 12 answers · 100%','12 of 12 answers · 100%'])
  for(const type of ['single_choice','dropdown','yes_no','consent']) {
    const labels=await choiceCard(type).locator('.answer-bucket strong').allTextContents()
    expect(labels.reduce((sum,label)=>sum+Number(label.split(' ')[0]),0)).toBe(12)
    expect(labels).toEqual(['6 of 12 answers · 50%','6 of 12 answers · 50%'])
  }
  for(const type of ['rating','nps']) {
    const labels=await choiceCard(type).locator('.answer-bucket strong').allTextContents()
    expect(labels.reduce((sum,label)=>sum+Number(label.split(' ')[0]),0)).toBe(12)
    expect(labels.every(label=>label.includes('of 12 answers'))).toBe(true)
  }
  const trends=page.getByRole('region',{name:'Trends over time',exact:true})
  await trends.getByLabel('Trend question',{exact:true}).selectOption(scenario.questions.find(question=>question.questionType==='yes_no')!.id)
  await trends.getByLabel('Answer to chart',{exact:true}).selectOption('true')
  await trends.getByLabel('Minimum answers per period',{exact:true}).fill('1')
  await trends.getByLabel('Period',{exact:true}).selectOption('quarter')
  await trends.getByRole('button',{name:'Show trends',exact:true}).click()
  const trendValues=trends.getByRole('region',{name:'Trend period values',exact:true})
  await expect(trendValues.getByRole('cell',{name:'50% 6 matching answers / 12 answered responses',exact:true})).toBeVisible()
  await capture('trend-numerator')
  if(process.env.PENCIL_CAPTURE_DIR) await trends.screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-trend-table.png`)})
  const ranking = scenario.questions.find(question => question.questionType === 'priority')!
  await expect(choiceCard('priority').locator('.answer-scope')).toContainText('First-priority choices.')
  await expect(choiceCard('priority').locator('.answer-bucket strong')).toHaveText(['6 of 12 answers · 50%', '6 of 12 answers · 50%'])
  await trends.getByLabel('Trend question', { exact: true }).selectOption(ranking.id)
  await expect(trends.getByLabel('Trend metric', { exact: true }).locator('option:checked')).toHaveText('First-choice share')
  await trends.getByLabel('Answer to chart', { exact: true }).selectOption(ranking.choices[0].id)
  await trends.getByRole('button', { name: 'Show trends', exact: true }).click()
  const firstChoice = trendValues.getByRole('cell', { name: '50% 6 first-choice answers / 12 answered responses', exact: true })
  await expect(firstChoice).toBeVisible()
  await expect(trends).toContainText('Ranked answer shares count only the first choice in each complete ranking.')
  const downloaded = page.waitForEvent('download')
  await trends.getByRole('button', { name: 'Export trend CSV', exact: true }).click()
  const download = await downloaded
  const stream = await download.createReadStream()
  let csv = ''
  for await (const chunk of stream!) csv += chunk.toString()
  const csvPeriods = csvRows(csv)
  const csvHeader = csvPeriods[0]
  const csvPoint = csvPeriods.slice(1).find(row => row[csvHeader.indexOf('denominator')] === '12')!
  expect(csvPoint[csvHeader.indexOf('question_type')]).toBe('priority')
  expect(csvPoint[csvHeader.indexOf('answer_share_value')]).toBe(ranking.choices[0].id)
  expect(csvPoint[csvHeader.indexOf('numerator')]).toBe('6')
  expect(csvPoint[csvHeader.indexOf('value')]).toBe('50')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.PENCIL_CAPTURE_DIR) {
    await trends.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-ranked-trend-viewport.png`) })
    await trends.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-ranked-trend.png`) })
    await firstChoice.scrollIntoViewIfNeeded()
    await trendValues.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-ranked-trend-values.png`) })
  }
  await capture('summary')

  const responseFilters = page.getByRole('region',{name:'Response ledger'})
  const summary = page.locator('.results-summary')
  const metric = (label:string) => summary.locator('article').filter({has:page.getByText(label,{exact:true})})
  const yesNo = scenario.questions.find(question => question.questionType === 'yes_no')!
  await openFilters(responseFilters)
  await responseFilters.getByRole('combobox',{name:'Question, hidden field or calculation',exact:true}).selectOption(yesNo.id)
  await responseFilters.getByLabel('Answer contains / equals').selectOption('true')
  await responseFilters.getByLabel('Source',{exact:true}).selectOption('direct')
  const filtered = await call<FlowResults>(`${scenario.path}/results?${new URLSearchParams({revisionId:scenario.revisionId,source:'direct',answerStepId:yesNo.id,answerValue:'true'})}`)
  expect(filtered).toMatchObject({completedResponses:6,starts:6,rateBasis:'responses',rateNumerator:6,rateDenominator:6,durationSamples:6})
  expect(filtered.averageCompletionMilliseconds).toBe(Math.round(filtered.totalCompletionMilliseconds/6))
  await expect(metric('Responses').locator('strong')).toHaveText('6')
  await expect(metric('Starts').locator('strong')).toHaveText('6')
  await expect(metric('Completion rate')).toContainText('6 completions / 6 filtered starts')
  await expect(metric('Completion rate').locator('strong')).toHaveText('100%')
  await expect(metric('Average time')).toContainText(`${filtered.totalCompletionMilliseconds}ms total / 6 completed responses`)
  await expect(answers.locator('.question-card').filter({has:page.getByRole('heading',{name:'Question yes_no',exact:true})})).toContainText('6 of 6 answers · 100%')
  await expect(text).toContainText('6 matching answers')
  await expect(page.getByText(/View-based rates are unfiltered by response filters;/)).toBeVisible()
  const devices = page.locator('.device-card')
  await expect(devices.getByRole('heading',{name:'Responses by device class'})).toBeVisible()
  await expect(devices).toContainText('6 filtered responses')
  await expect(devices.locator('.device-row').filter({hasText:'desktop'})).toContainText('6 / 6 · 100%')
  await expect(devices.locator('.device-row').filter({hasText:'mobile'})).toContainText('0 / 6 · 0%')
  await responseFilters.getByLabel('Device class',{exact:true}).selectOption('mobile')
  await expect(devices).toContainText('0 filtered responses')
  await expect(metric('Responses').locator('strong')).toHaveText('0')
  await expect(metric('Starts').locator('strong')).toHaveText('0')
  await expect(choiceCard('single_choice').locator('.answer-bucket strong')).toHaveText(['0 of 0 answers · No rate','0 of 0 answers · No rate'])
  await expect(metric('Completion rate')).toContainText('0 completions / 0 filtered starts')
  await expect(metric('Completion rate').locator('strong')).toHaveText('No samples')
  await expect(metric('Average time')).toContainText('0ms total / 0 completed responses')
  await responseFilters.getByLabel('Device class',{exact:true}).selectOption('')
  await expect(devices.locator('.device-row').filter({hasText:'desktop'})).toContainText('6 / 6 · 100%')
  await responseFilters.getByLabel('Answer contains / equals').selectOption('false')
  await expect(devices.locator('.device-row').filter({hasText:'mobile'})).toContainText('6 / 6 · 100%')
  const selectRevision = async (revision: string) => {
    const request = page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === scenario.path + '/results' && url.searchParams.get('revisionId') === (revision === 'all' ? null : revision || null) &&
        url.searchParams.has('allRevisions') === (revision === 'all')
    })
    await page.getByLabel('Published revision').selectOption(revision)
    expect((await request).ok()).toBe(true)
    await expect(page.locator('section.results')).toHaveAttribute('aria-busy', 'false')
  }
  await selectRevision('all')
  await expect(answers.getByRole('heading',{level:3})).toHaveCount(26)
  await expect(metric('Responses').locator('strong')).toHaveText('6')
  const versions=answers.locator('.question-card').filter({has:page.getByRole('heading',{name:'Question yes_no',exact:true})})
  await expect(versions).toHaveCount(2)
  await expect(versions.filter({hasText:'Revision 1'})).toContainText('6 answers')
  await expect(versions.filter({hasText:'Revision 2'})).toContainText('No answers yet.')
  await selectRevision('')
  await expect(page.locator('.device-card')).toContainText('0 filtered responses')
  await expect(metric('Responses').locator('strong')).toHaveText('0')
  await selectRevision(scenario.revisionId)
  await expect(page.locator('.device-card').locator('.device-row').filter({hasText:'mobile'})).toContainText('6 / 6 · 100%')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({page}).include('.operator-content').analyze()).violations.filter(violation=>violation.impact==='serious'||violation.impact==='critical')).toEqual([])
  expect(hydrationErrors).toEqual([])
  await capture('device-filtered')
  if(process.env.PENCIL_CAPTURE_DIR) {
    await page.locator('.device-card').screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-device-filtered.png`)})
    await responseFilters.screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-ledger-device-filtered.png`)})
  }
  await clearResponseFilters(responseFilters)
  await expect(page.locator('.device-card').getByRole('heading',{name:'Starts by device class'})).toBeVisible()
  await expect(page.locator('.device-card')).toContainText('12 recorded starts')
  await expect(metric('Responses').locator('strong')).toHaveText('12')
  await expect(metric('Starts').locator('strong')).toHaveText('12')
  await expect(metric('Completion rate')).toContainText('12 completions / 0 views')
  await expect(metric('Completion rate').locator('strong')).toHaveText('No samples')
  await expect(metric('Average time')).toContainText('12 completed responses')

  const crosstab = page.locator('section.crosstab')
  await crosstab.getByRole('combobox', { name: 'Rows', exact: true }).selectOption({ label: 'Question single_choice' })
  await crosstab.getByRole('combobox', { name: 'Columns', exact: true }).selectOption({ label: 'Question yes_no' })
  await crosstab.getByRole('button', { name: 'Cross', exact: true }).click()
  const table = crosstab.getByRole('table')
  await expect(table.getByRole('columnheader')).toHaveText(['Question single_choice', 'Yes', 'No', 'Row total'])
  // Coffee answered Yes six times and Tea No six times; the empty cells are below the default threshold of 5.
  await expect(table.getByRole('row', { name: /^Coffee/ })).toContainText('6Row withheldColumn withheld')
  await expect(table.getByRole('row', { name: /^Coffee/ }).getByText('suppressed', { exact: true })).toBeVisible()
  await expect(table.getByRole('row', { name: /^Column total/ })).toHaveText(/withheld.*withheld.*withheld/)
  await expect(crosstab.getByText(/2 cells have fewer than 5 responses and are suppressed \(ANLY-005\)/)).toBeVisible()
  await expect(crosstab.getByText('Chi-square is withheld because a suppressed cell could be recovered from it.')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).include('.crosstab').analyze()).violations).toEqual([])
  if (process.env.PENCIL_CAPTURE_DIR) await crosstab.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-results-crosstab.png`) })
  const select = await page.getByLabel('Published revision').boundingBox()
  const compare = page.getByRole('button', { name: 'Compare revisions', exact: true })
  const button = await compare.boundingBox(); expect(button!.y - (select!.y + select!.height)).toBeGreaterThanOrEqual(12)
  await compare.click(); await expect(page.getByRole('heading', { name: 'Compare revisions', exact: true })).toBeVisible()
  expect(await page.locator('.operator-content').innerText()).not.toMatch(/\b[0-9A-HJKMNP-TV-Z]{26}\b/)
  if (info.project.name === 'mobile') for (const version of await page.locator('#revision-comparison section[aria-label]').all()) {
    const bounds = await version.boundingBox()
    const parentWidth = await version.evaluate(element => element.parentElement!.getBoundingClientRect().width)
    expect(bounds!.width).toBeGreaterThanOrEqual(parentWidth - 1)
  }
  await expect(answers).toHaveCount(0); await expect(page.getByRole('heading', { name: 'Response ledger' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).include('.operator-content').analyze()).violations).toEqual([])
  await capture('comparison')
  await page.getByRole('button', { name: 'Back to results' }).click(); await expect(answers).toBeVisible()
  await expect(page.getByLabel('Email me about completed responses')).toHaveValue('immediately')
  await page.getByLabel('Email me about completed responses').selectOption('off')
  await expect(page.getByText('Your notification preference is saved.')).toBeVisible()
  const ledger = page.getByRole('region', { name: 'Response ledger' })
  await expect(ledger.getByRole('button', { name: 'View answers', exact: true })).toHaveCount(12)
  await ledger.getByRole('button', { name: 'View answers', exact: true }).first().click()
  await expect(ledger.locator('.ledger-answer')).toHaveCount(13)
  for (const control of await ledger.getByRole('button', { name: /Previous responses|Next responses/ }).all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await ledger.getByRole('button', { name: 'Erase response', exact: true }).click()
  await expect(ledger.getByRole('alert')).toContainText(/all its answers and pending effects/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).include('.operator-content').analyze()).violations).toEqual([])
  await capture('erase-confirmation')
  await ledger.getByRole('button', { name: 'Keep response' }).click()
  await expect(ledger.getByText('12 matching completed responses', { exact: false })).toBeVisible()
  await ledger.getByRole('button', { name: 'Erase response', exact: true }).click(); await ledger.getByRole('button', { name: 'Confirm erasure' }).click()
  await expect(ledger.getByText('11 matching completed responses', { exact: false })).toBeVisible()
  await expect(metric('Responses').locator('strong')).toHaveText('11')
  await expect(metric('Starts').locator('strong')).toHaveText('12')
  await expect(metric('Completion rate')).toContainText('11 completions / 0 views')
  await expect(metric('Average time')).toContainText('11 completed responses')
  await capture('after-erasure')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).include('.operator-content').analyze()).violations).toEqual([])
  await operatorDisclosureExposure(page, call, `disclosure-${info.project.name}-${Date.now()}`, capture)
  await savedReportsJourney(page, call, `shared-${info.project.name}-${Date.now()}`, capture)

  const scores = await collectScoreTrendScenario(call, `scores-${info.project.name}-${Date.now()}`)
  await page.goto(`/app/flows/${scores.flow.id}/results`)
  await expect(page.locator('.results-summary').getByText('6', { exact: true }).first()).toBeVisible()
  for (const [type, mode, value] of [
    ['csat', 'CSAT satisfied share', '50% 2 satisfied answers (4–5) / 4 answered responses'],
    ['thumbs_rating', 'Thumbs-up share', '60% 3 thumbs-up answers / 5 answered responses'],
  ]) {
    await trends.getByLabel('Trend question', { exact: true }).selectOption(scores.questions.find(question => question.questionType === type)!.id)
    await expect(trends.getByLabel('Trend metric', { exact: true }).locator('option:checked')).toHaveText(mode)
    await trends.getByLabel('Minimum answers per period', { exact: true }).fill('1')
    await trends.getByLabel('Period', { exact: true }).selectOption('quarter')
    await trends.getByRole('button', { name: 'Show trends', exact: true }).click()
    await expect(trendValues.getByRole('cell', { name: value, exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.PENCIL_CAPTURE_DIR) {
      await trends.scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-${type}-score-viewport.png`) })
      await trends.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-${type}-score-trend.png`) })
      await trendValues.getByRole('cell', { name: value, exact: true }).scrollIntoViewIfNeeded()
      await trendValues.screenshot({ path: join(process.env.PENCIL_CAPTURE_DIR, `${info.project.name}-${type}-score-values.png`) })
    }
  }
})
