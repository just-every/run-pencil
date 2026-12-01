import { signInEmptyWorkspace } from './authoring-helpers'
import { contract } from './contract'
import { expect } from './fixtures'

contract('DIST-016', 'Share schedules and skips a recurring public survey and Results offers the survey run period', async ({ page }) => {
  await signInEmptyWorkspace(page)
  const slug = `recurring-survey-${Date.now()}`
  async function post<T>(path: string, data: unknown) {
    const response = await page.request.post(path, { data })
    expect(response.status(), path).toBeLessThan(300)
    return response.json() as Promise<T>
  }
  const flow = await post<{ id: string }>('/api/app/flows', { title: 'Repeat feedback', slug })
  const root = `/api/app/flows/${flow.id}`
  const version = async () => (await (await page.request.get(root + '/draft')).json()).flow.draftVersion
  await post(root + '/draft/steps', { expectedVersion: await version(), step: {kind:'question',questionType:'nps',prompt:'Would you recommend us?',required:true} })
  await post(root + '/draft/steps', { expectedVersion: await version(), step: {kind:'completion',questionType:null,prompt:'Thanks for your feedback'} })
  await post(root + '/publish', { expectedVersion: await version() })

  await page.goto(`/app/flows/${flow.id}/builder?panel=share`)
  await expect(page).toHaveURL(/\?panel=share$/)
  await page.getByText('Surveys and invitations', {exact:true}).click()
  const schedule = page.getByRole('region', {name:'Recurring surveys'})
  await expect(schedule).toBeVisible()
  await schedule.getByLabel('Schedule name').fill('Monthly customer pulse')
  await schedule.getByLabel('Repeat').selectOption('monthly')
  const start = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0,16)
  await schedule.getByLabel('First run (UTC)').fill(start)
  await schedule.getByRole('button', {name:'Schedule survey'}).click()
  await expect(schedule.getByRole('status')).toHaveText('Survey scheduled.')
  const run = schedule.getByRole('region',{name:'Monthly customer pulse'})
  await expect(run.getByRole('listitem')).toHaveCount(1)
  await run.getByRole('button',{name:'Skip occurrence'}).click()
  await expect(schedule.getByRole('status')).toHaveText('Occurrence skipped.')
  await expect(run.getByRole('listitem').filter({hasText:'Skipped'})).toHaveCount(1)
  await expect(run.getByRole('listitem').filter({hasText:'Upcoming'})).toHaveCount(1)

  await page.goto(`/app/flows/${flow.id}/results`)
  const trends = page.getByRole('region',{name:'Trends over time'})
  await trends.getByLabel('Period',{exact:true}).selectOption('occurrence')
  await trends.getByRole('button',{name:'Show trends'}).click()
  await expect(trends.getByText('No survey runs in this date range.')).toBeVisible()

  const firstLocal = new Date(Date.now() + 3 * 60_000).toISOString().slice(0,16)
  const upcoming = await post<{dueAt:string}>(root + '/surveys', {
    name:'Publish proof', cadence:'weekly', channel:'public', firstLocal,
  })
  const scheduledTime = Date.parse(upcoming.dueAt)
  // The local Workers runtime dispatches the same scheduled handler with the requested clock.
  expect((await page.request.get(`/cdn-cgi/local/scheduled?time=${scheduledTime}`)).status()).toBe(200)

  const draft = await (await page.request.get(root + '/draft')).json()
  const updated = await page.request.put(root + '/draft', {
    headers:{Origin:new URL(page.url()).origin},
    data:{stepId:draft.steps[0].id, prompt:'Would you recommend our new service?', required:true, expectedVersion:draft.flow.draftVersion},
  })
  expect(updated.status()).toBe(200)
  await post(root + '/publish', {expectedVersion:await version()})
  await page.goto(`/app/flows/${flow.id}/builder?panel=share`)
  await page.getByText('Surveys and invitations', {exact:true}).click()
  const launched = page.getByRole('region',{name:'Publish proof'})
  await expect(launched.getByText('Launched',{exact:true})).toBeVisible()
  await launched.getByText(/^QR and kiosk · Publish proof/).click()
  const download = page.waitForEvent('download')
  await launched.getByRole('link',{name:/QR \(SVG\)/}).click()
  expect((await download).suggestedFilename()).toMatch(/\.svg$/)
  await launched.getByRole('link',{name:'Open run link'}).click()
  await expect(page.getByText('Would you recommend us?',{exact:true})).toBeVisible()
  await page.goto('/f/' + slug)
  await expect(page.getByText('Would you recommend our new service?',{exact:true})).toBeVisible()
})
