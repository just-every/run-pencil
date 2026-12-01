import { appHeaders } from './api-headers'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { contract } from './contract'
import { expect, test, openMailLink } from './fixtures'
import { operatorEmail } from './auth-identity'
import AxeBuilder from '@axe-core/playwright'
import type { BuilderDraft, FlowResults } from '../../src/core/app/api'
import { openFilters, clearResponseFilters } from './filter-helpers'
contract(['RSLT-001','RSLT-003','LEDG-001','LEDG-003','BASE-PUBLIC-003'], 'full text counts and Previous retain every byte-bounded response page',async({page},info)=> {
  test.setTimeout(180000)
  const capture=async(name:string)=> { if(process.env.PENCIL_CAPTURE_DIR) { await mkdir(process.env.PENCIL_CAPTURE_DIR,{recursive:true});await page.screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-${name}.png`)}) } }
  await page.setViewportSize(info.project.name==='mobile'?{width:390,height:844}:{width:1440,height:900})
  await page.goto('/signin');await page.getByLabel('Operator email').fill(operatorEmail())
  await page.getByRole('button',{name:/Send.*link/i}).click();await openMailLink(page, operatorEmail());await page.getByRole('button',{name:'Confirm',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Your flows'})).toBeVisible()
  let serial=0
  const call=async<T,>(path:string,data?:unknown):Promise<T>=> {
    const response=await page.request.fetch(path,{method:data===undefined?'GET':'POST',headers:{...appHeaders,'CF-Connecting-IP':`198.18.177.${++serial % 250}`},...(data===undefined?{}:{data})})
    expect(response.status(),path).toBeLessThan(300)
    return response.status()===204 ? undefined as T : await response.json() as T
  }
  const slug=`text-count-${info.project.name}-${Date.now()}`
  const flow=await call<{id:string}>('/api/app/flows',{title:'Retained response pages',slug}),path=`/api/app/flows/${flow.id}`
  let draft=await call<BuilderDraft>(`${path}/draft`)
  await call(`${path}/draft/steps`,{expectedVersion:draft.flow.draftVersion,step:{kind:'question',questionType:'long_text',prompt:'Retained comment',required:false}})
  draft=await call<BuilderDraft>(`${path}/draft`)
  await call(`${path}/draft/steps`,{expectedVersion:draft.flow.draftVersion,step:{kind:'completion',questionType:null,prompt:'Done'}})
  // The comparison is available after the second publication. Both revisions
  // are still empty here, so a zero denominator cannot be mistaken for 0%.
  draft=await call<BuilderDraft>(`${path}/draft`)
  await call(`${path}/publish`,{expectedVersion:draft.flow.draftVersion})
  draft=await call<BuilderDraft>(`${path}/draft`);const publication=await call<{revision:{id:string}}>(`${path}/publish`,{expectedVersion:draft.flow.draftVersion})
  const resultsPath = `/app/flows/${flow.id}/results`
  await page.goto(resultsPath)
  const summary=page.locator('.results-summary')
  const metric=(label:string)=>summary.locator('article').filter({has:page.getByText(label,{exact:true})})
  await expect(metric('Completion rate').locator('strong')).toHaveText('No samples')
  await page.getByRole('button', { name: 'Compare revisions', exact: true }).click()
  await expect(page.getByText('No rate answered · 0 / 0 released responses from revisions containing this question', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back to results', exact: true }).click()
  const view=()=>call(`/api/public/flows/${slug}/views`,{revisionId:publication.revision.id,source:'direct'})
  await view();await view()
  for(let index=0;index<71;index++) {
    await view()
    const session=await call<{sessionId:string;sessionToken:string}>(`/api/public/flows/${slug}/sessions`,{deviceClass:'desktop',source:'direct'})
    const marker = index < 2 ? 'seaglass ' : ''
    const receipt=await call<{responseId:string;disposition:string}>(`/api/public/flows/${slug}/responses`,{...session,idempotencyKey:`count-${session.sessionId}-${index}`,answers:[{stepId:draft.steps[0].id,value:`É%_'" answer ${String(index).padStart(3,'0')} ${marker}`.padEnd(700,'z')}]})
    if(receipt.disposition==='quarantined') await call(`/api/app/responses/${receipt.responseId}/release`,{})
  }
  await page.goto(resultsPath)
  await expect(metric('Responses').locator('strong')).toHaveText('71')
  await expect(metric('Starts').locator('strong')).toHaveText('71')
  await expect(metric('Completion rate')).toContainText('71 completions / 73 views')
  await expect(metric('Completion rate').locator('strong')).toHaveText('97%')
  await expect(page.getByText('Your choice applies only to your account and this flow.')).toBeVisible()
  await expect(page.getByText(/Daily digest is not available/)).toHaveCount(0)
  const answers=page.getByRole('region',{name:'Answers',exact:true})
  await expect(answers.getByText('71 matching answers · latest first · 5 on this page')).toBeVisible()
  await capture('full-text-count')
  await answers.getByRole('searchbox').fill('é%_');await expect(answers.getByText('71 matching answers · latest first · 5 on this page')).toBeVisible()
  await answers.getByRole('searchbox').fill('seaglass')
  await expect(answers.getByText('2 matching answers · latest first · 2 on this page')).toBeVisible()
  await expect(answers.getByText(/^É%_'" answer 00[01] seaglass/)).toHaveCount(2)
  await answers.getByRole('searchbox').fill('answer 000');await expect(answers.getByText('1 matching answer · latest first · 1 on this page')).toBeVisible()
  await expect(answers.getByText(/^É%_'" answer 000/)).toBeVisible()
  await expect(answers.getByText(/^É%_'" answer 001/)).toHaveCount(0)
  await answers.getByRole('searchbox').fill('moonstone')
  await expect(answers.getByText('0 matching answers · latest first · 0 on this page')).toBeVisible()
  await expect(answers.getByText(/^É%_'" answer 00[01]/)).toHaveCount(0)
  await answers.getByRole('searchbox').fill('');await answers.getByRole('button',{name:'Show more answers'}).click()
  await expect(answers.getByText('71 matching answers · latest first · 10 on this page')).toBeVisible()
  const ledger=page.getByRole('region',{name:'Response ledger'})
  await openFilters(ledger)
  await ledger.getByLabel('Source',{exact:true}).selectOption('direct')
  await ledger.getByLabel('Device class',{exact:true}).selectOption('desktop')
  await ledger.getByRole('searchbox',{name:'Search responses',exact:true}).fill('answer 000')
  await ledger.getByRole('searchbox',{name:'Search responses',exact:true}).press('Enter')
  const filtered=await call<FlowResults>(`${path}/results?${new URLSearchParams({revisionId:publication.revision.id,source:'direct',deviceClass:'desktop',search:'answer 000'})}`)
  expect(filtered).toMatchObject({completedResponses:1,starts:1,rateBasis:'responses',rateNumerator:1,rateDenominator:1,views:73,durationSamples:1})
  await expect(metric('Responses').locator('strong')).toHaveText('1')
  await expect(metric('Starts').locator('strong')).toHaveText('1')
  await expect(metric('Completion rate')).toContainText('1 completion / 1 filtered start')
  await expect(metric('Average time')).toContainText(`${filtered.totalCompletionMilliseconds}ms total / 1 completed response`)
  await expect(answers.getByText('1 matching answer · latest first · 1 on this page')).toBeVisible()
  await expect(ledger.locator('.ledger-row')).toHaveCount(1)
  await expect(page.getByText(/View-based rates are unfiltered by response filters; 73 views/)).toBeVisible()
  await ledger.getByRole('button',{name:'Clear response filters',exact:true}).click()
  await expect(metric('Completion rate')).toContainText('71 completions / 73 views')
  await expect(metric('Starts').locator('strong')).toHaveText('71')
  await expect(answers.getByText('71 matching answers · latest first · 5 on this page')).toBeVisible()
  await expect(ledger.getByText('1–25 / 71',{exact:true})).toBeVisible()
  await ledger.getByRole('button',{name:'Next responses'}).click();await expect(ledger.getByText('26–50 / 71',{exact:true})).toBeVisible()
  await ledger.getByRole('button',{name:'Next responses'}).click();await expect(ledger.getByText('51–71 / 71',{exact:true})).toBeVisible()
  await ledger.getByRole('button',{name:'Previous responses'}).click();await expect(ledger.getByText('26–50 / 71',{exact:true})).toBeVisible()
  const firstPage=page.waitForResponse(response=>{
    const url=new URL(response.url())
    return url.pathname===`${path}/ledger` && url.searchParams.get('offset')==='0'
  })
  await ledger.getByRole('button',{name:'Previous responses'}).click();await firstPage
  await expect(ledger.getByText('1–25 / 71',{exact:true})).toBeVisible()
  await expect(ledger.getByRole('button',{name:'Previous responses'})).toBeDisabled()
  await ledger.getByRole('button',{name:'Previous responses'}).scrollIntoViewIfNeeded();await capture('ledger-history')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  expect((await new AxeBuilder({page}).include('.operator-content').analyze()).violations.filter(v=>['serious','critical'].includes(v.impact??''))).toEqual([])
  // Distinct populated revisions make a fallback to a single revision observable.
  draft=await call<BuilderDraft>(`${path}/draft`)
  const second=await call<{revision:{id:string}}>(`${path}/publish`,{expectedVersion:draft.flow.draftVersion})
  const session=await call<{sessionId:string;sessionToken:string}>(`/api/public/flows/${slug}/sessions`,{deviceClass:'mobile',source:'direct'})
  const receipt=await call<{responseId:string;disposition:string}>(`/api/public/flows/${slug}/responses`,{...session,idempotencyKey:`second-${session.sessionId}`,answers:[{stepId:draft.steps[0].id,value:'Only revision two'}]})
  if(receipt.disposition==='quarantined') await call(`/api/app/responses/${receipt.responseId}/release`,{})
  await page.reload()
  await expect(metric('Responses').locator('strong')).toHaveText('1')
  await page.getByLabel('Published revision').selectOption(publication.revision.id)
  await expect(metric('Responses').locator('strong')).toHaveText('71')
  await page.getByLabel('Published revision').selectOption('all')
  await expect(metric('Responses').locator('strong')).toHaveText('72')
  await expect(metric('Starts').locator('strong')).toHaveText('72')
  await expect(metric('Completion rate')).toContainText('72 completions / 73 views')
  await expect(answers.getByText('Only revision two',{exact:true})).toBeVisible()
  await expect(ledger.getByText('1–25 / 72',{exact:true})).toBeVisible()
  await capture('all-published-revisions')

  const workspace=await call<{timeZone:string}>('/api/app/workspace')
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:workspace.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date())
  const today=['year','month','day'].map(type=>parts.find(part=>part.type===type)!.value).join('-')
  const shifted=(days:number)=>new Date(Date.parse(today+'T12:00:00Z')+days*86400000).toISOString().slice(0,10)
  const firstDay=shifted(-1),lastDay=shifted(1)
  const from=()=>ledger.getByLabel('Submitted from'), through=()=>ledger.getByLabel('Submitted through')
  // Each bound alone excludes the real responses; a surrounding range includes them.
  // Different dates expose swapped or mirrored inputs and tolerate a midnight boundary.
  await clearResponseFilters(ledger);await openFilters(ledger)
  await from().fill(shifted(2))
  await expect(metric('Responses').locator('strong')).toHaveText('0')
  await expect(metric('Starts').locator('strong')).toHaveText('0')
  await expect(metric('Completion rate').locator('strong')).toHaveText('No samples')
  await expect(metric('Completion rate')).toContainText('0 completions / 0 views')
  await expect(ledger.locator('.ledger-row')).toHaveCount(0)
  await from().fill('')
  await through().fill(shifted(-2))
  await expect(metric('Responses').locator('strong')).toHaveText('0')
  await expect(metric('Completion rate').locator('strong')).toHaveText('No samples')
  await expect(ledger.locator('.ledger-row')).toHaveCount(0)
  await through().fill(lastDay);await from().fill(firstDay)
  await expect(metric('Responses').locator('strong')).toHaveText('72')
  await expect(metric('Completion rate')).toContainText('72 completions / 73 views')
  await expect(from()).toHaveValue(firstDay);await expect(through()).toHaveValue(lastDay)
  await openFilters(ledger)
  await ledger.getByLabel('Source',{exact:true}).selectOption('direct')
  await expect(metric('Completion rate')).toContainText('72 completions / 72 filtered starts')
  // Changing revisions remounts the ledger; the dates must still state the applied scope.
  await page.getByLabel('Published revision').selectOption(publication.revision.id)
  await expect(metric('Responses').locator('strong')).toHaveText('71')
  await expect(from()).toHaveValue(firstDay);await expect(through()).toHaveValue(lastDay)
  // The same submission-time bounds must still exclude responses with source + revision applied.
  await through().fill(shifted(3));await from().fill(shifted(2))
  await expect(metric('Responses').locator('strong')).toHaveText('0')
  await expect(metric('Completion rate')).toContainText('0 completions / 0 filtered starts')
  await expect(ledger.locator('.ledger-row')).toHaveCount(0)
  await openFilters(ledger)
  await from().fill(firstDay);await through().fill(lastDay)
  await expect(metric('Responses').locator('strong')).toHaveText('71')
  await capture('combined-dates-revision')
  if(process.env.PENCIL_CAPTURE_DIR) await ledger.locator('.ledger-filters').screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-applied-date-inputs.png`)})
  await clearResponseFilters(ledger);await openFilters(ledger)
  await expect(from()).toHaveValue('');await expect(through()).toHaveValue('')
  await expect(metric('Completion rate')).toContainText('71 completions / 73 views')

  // A retained quarantined response starts but does not complete this filtered cohort.
  const held=await call<{sessionId:string;sessionToken:string}>(`/api/public/flows/${slug}/sessions`,{deviceClass:'mobile',source:'direct'})
  const quarantine=await call<{responseId:string;disposition:string}>(`/api/public/flows/${slug}/responses`,{...held,idempotencyKey:`held-${held.sessionId}`,honeypot:'bot',answers:[{stepId:draft.steps[0].id,value:'Only revision two'}]})
  expect(quarantine.disposition).toBe('quarantined')
  await page.getByLabel('Published revision').selectOption(second.revision.id)
  await openFilters(ledger)
  await ledger.getByLabel('Source',{exact:true}).selectOption('direct')
  await expect(metric('Responses').locator('strong')).toHaveText('1')
  await expect(metric('Starts').locator('strong')).toHaveText('2')
  await expect(metric('Completion rate')).toContainText('1 completion / 2 filtered starts')
  await expect(metric('Completion rate').locator('strong')).toHaveText('50%')
  await expect(ledger.locator('.ledger-row')).toHaveCount(1)
  await capture('unequal-started-to-completed')
  if(process.env.PENCIL_CAPTURE_DIR) {
    await summary.screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-unequal-rate-card.png`)})
    await page.goto('/docs/results')
    await page.screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-results-guide.png`),fullPage:true})
  }

})
