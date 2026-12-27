import { expect, type Locator, type Page, type Request } from '@playwright/test'
import type { BuilderDraft } from '../../src/core/app/api'
import { flowTemplates } from '../../src/core/features/flows/templates'

/** First answers on both sides of each template's rule. The same score takes the rule on one scale and the default on the other. */
const compared = {
  'Prototype feedback': ['Needs attention', 'Positive'],
  'Training satisfaction': ['3', '4'],
  'Booking effort': ['4', '5'],
}
const prototype = 'Prototype feedback'
type Trials = Record<string, string[][]>

const gallery = (page: Page) => ({
  search: page.getByLabel('Search templates', { exact: true }),
  category: page.getByLabel('Template category', { exact: true }),
  title: page.getByLabel('Flow name', { exact: true }),
  link: page.getByLabel('Public link', { exact: true }),
  selected: page.getByRole('group', { name: 'Flow templates' }).getByRole('button', { pressed: true }),
  launch: (name: string) => page.getByRole('button', { name: `Preview ${name}`, exact: true }),
  trial: page.getByRole('dialog'),
})
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true })
const question = (trial: Locator) => trial.getByRole('heading', { level: 3 })
const radio = (scope: Locator, answer: string) => scope.getByRole('radio', /^\d/.test(answer) ? { name: new RegExp(`^${answer}, `) } : { name: answer, exact: true })

/** Runs one part of a journey and proves it sent nothing that could change stored data. */
async function withoutWrites(page: Page, journey: () => Promise<void>) {
  const writes: string[] = []
  const note = (request: Request) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(`${request.method()} ${new URL(request.url()).pathname}`) }
  page.on('request', note)
  try { await journey(); expect(writes).toEqual([]) } finally { page.off('request', note) }
}

/** The prompts a stored draft leads to from one first answer, read from its own steps and rules. */
export function storedPath(draft: BuilderDraft, answer: string) {
  const first = draft.steps.find(step => step.position === 0)!
  const choice = draft.choices.find(choice => choice.stepId === first.id && choice.label === answer)
  const rule = draft.branchRules.find(rule => {
    if (rule.sourceStepId !== first.id) return false
    if (rule.predicateKind === 'equals') return rule.expectedValue === choice!.id
    if (rule.predicateKind === 'greater_than') return Number(answer) > Number(rule.expectedValue)
    throw new Error(`Unexpected template rule ${rule.predicateKind}.`)
  })
  const byId = (id: string | null) => draft.steps.find(step => step.id === id)!
  const followUp = byId(rule?.destinationStepId ?? first.nextStepId)
  return [first.prompt, followUp.prompt, byId(followUp.nextStepId).prompt]
}

/** The selected template's outline names every first answer beside the stored question it leads to. */
export function expectStoredOutline(outline: string[], draft: BuilderDraft) {
  const answers = draft.choices.filter(choice => choice.stepId === draft.steps.find(step => step.position === 0)!.id).map(choice => choice.label)
  const followUps = [...new Set(answers.map(answer => storedPath(draft, answer)[1]))]
  expect(outline).toHaveLength(followUps.length)
  for (const answer of answers) expect(outline.filter(line => line.includes(answer) && line.includes(storedPath(draft, answer)[1]))).toHaveLength(1)
}
export const templateOutline = (page: Page) => page.getByRole('figure', { name: 'First question preview' }).getByRole('listitem')

/** Compare alternatives while the original template and draft details stay selected. Returns every prompt that was shown. */
export async function compareTemplatePaths(page: Page): Promise<Trials> {
  const { search, category, title, link, selected, launch, trial } = gallery(page)
  const original = await selected.innerText()
  await title.fill('Studio print pickup')
  await link.fill('studio-print-pickup')
  const note = trial.getByRole('textbox')
  const shown: Trials = {}
  await withoutWrites(page, async () => {
    await category.selectOption('Product research')
    await search.fill(prototype)
    await search.press('Enter')
    await launch(prototype).press('Enter')
    await expect(trial).toHaveAccessibleName(prototype)
    await expect(trial.getByRole('radio', { checked: true })).toHaveCount(0)
    const first = await question(trial).innerText()
    await expect(question(trial)).toHaveAccessibleDescription(/\b1\b.*\b2\b/)
    // An unanswered required question explains itself and keeps the visitor there.
    await button(trial, 'Continue').click()
    await expect(trial.getByRole('alert')).toBeVisible()
    await expect(question(trial)).toHaveText(first)
    await expect(radio(trial, 'Positive')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(question(trial)).not.toHaveText(first)
    const improve = await question(trial).innerText()
    await expect(question(trial)).toHaveAccessibleDescription(/\b2\b.*\b2\b/)
    await note.fill('Make the stencil wider.')
    // Another branch asks something else, and the answer left behind does not come back.
    await button(trial, 'Back').click()
    await expect(radio(trial, 'Needs attention')).toBeChecked()
    await radio(trial, 'Positive').click()
    await button(trial, 'Continue').click()
    await expect(question(trial)).not.toHaveText(improve)
    await expect(note).toHaveValue('')
    const keep = await question(trial).innerText()
    await button(trial, 'Back').click()
    await radio(trial, 'Needs attention').click()
    await button(trial, 'Continue').click()
    await expect(question(trial)).toHaveText(improve)
    await expect(note).toHaveValue('')
    await button(trial, 'Preview ending').click()
    await expect(trial.getByRole('textbox').or(trial.getByRole('radio'))).toHaveCount(0)
    const ending = await question(trial).innerText()
    shown[prototype] = [[first, improve, ending], [first, keep, ending]]
    await button(trial, 'Start over').click()
    await expect(question(trial)).toHaveText(first)
    await expect(trial.getByRole('radio', { checked: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(launch(prototype)).toBeFocused()
    await expect(search).toHaveValue(prototype)
    await expect(category).toHaveValue('Product research')

    await category.selectOption('All categories')
    for (const [name, answers] of Object.entries(compared).filter(([name]) => !shown[name])) {
      await search.fill(name)
      await launch(name).click()
      const opening = await question(trial).innerText(), followUps: string[] = []
      for (const answer of answers) {
        if (followUps.length) await button(trial, 'Back').click()
        await radio(trial, answer).click()
        await button(trial, 'Continue').click()
        followUps.push(await question(trial).innerText())
        await expect(note).toHaveAccessibleName(followUps.at(-1)!)
      }
      expect(followUps[0]).not.toBe(followUps[1])
      await button(trial, 'Preview ending').click()
      const closing = await question(trial).innerText()
      shown[name] = followUps.map(followUp => [opening, followUp, closing])
      await button(trial, 'Close preview').click()
      await expect(trial).toHaveCount(0)
    }
    await search.fill('')
    await expect(selected).toHaveText(original)
    await expect(title).toHaveValue('Studio print pickup')
    await expect(link).toHaveValue('studio-print-pickup')
  })
  return shown
}

/** Abandon a half-finished trial beside real drafts of the same templates: nothing is kept and no draft changes. */
export async function cancelTrialBesideDrafts(page: Page, shown: Trials) {
  const drafts: string[] = []
  const read = async (id: string) => (await page.request.get(`/api/app/flows/${id}/draft`)).json() as Promise<BuilderDraft>
  for (const [name, answers] of Object.entries(compared)) {
    const created = await page.request.post('/api/app/flows', { data: { title: `Earlier ${name}`, slug: `earlier-${crypto.randomUUID()}`, template: flowTemplates.find(item => item.title === name)!.id } })
    expect(created.status(), await created.text()).toBe(201)
    drafts.push((await created.json()).id)
    // The trial showed exactly what a draft of the same template stores.
    const draft = await read(drafts.at(-1)!)
    expect(shown[name]).toEqual(answers.map(answer => storedPath(draft, answer)))
  }
  const stored = async () => ({ flows: await (await page.request.get('/api/app/dashboard')).json(), drafts: await Promise.all(drafts.map(read)) })
  const before = await stored()

  const { search, title, link, launch, trial } = gallery(page)
  const note = trial.getByRole('textbox')
  const populate = async (answer: string) => {
    await search.fill(prototype)
    await launch(prototype).click()
    await expect(trial.getByRole('radio', { checked: true })).toHaveCount(0)
    await radio(trial, answer).click()
    await button(trial, 'Continue').click()
    await expect(note).toHaveValue('')
    await note.fill('An unfinished thought about the stencil.')
  }
  const openGallery = () => page.getByRole('button', { name: 'New flow', exact: true }).click()
  await withoutWrites(page, async () => {
    await openGallery()
    await populate('Needs attention')
    await page.keyboard.press('Escape')
    await expect(trial).toHaveCount(0)
    await expect(launch(prototype)).toBeFocused()
    await populate('Positive')
    await page.reload()
    await expect(page.locator('.operator-shell[data-hydrated=true]')).toBeVisible()
    await expect(trial).toHaveCount(0)
    await openGallery()
    await expect(title).toHaveValue('')
    await expect(link).toHaveValue('')
    await search.fill(prototype)
    await launch(prototype).click()
    await expect(trial.getByRole('radio', { checked: true })).toHaveCount(0)
    await button(trial, 'Close preview').click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.locator('.flow-card')).toHaveCount(before.flows.length)
  })
  expect(await stored()).toEqual(before)

  // The earlier draft's own preview takes the same branches, and trying them leaves it as it was.
  await page.goto(`/app/flows/${drafts[0]}/builder`)
  await page.getByRole('button', { name: 'Preview draft', exact: true }).click()
  const draftPreview = page.getByRole('region', { name: 'Draft preview', exact: true })
  const prompt = draftPreview.getByRole('heading', { level: 2 })
  for (const [index, answer] of compared[prototype].entries()) {
    const [first, followUp] = shown[prototype][index]
    await expect(prompt).toHaveText(first)
    await radio(draftPreview, answer).click()
    await button(draftPreview, 'Continue preview').click()
    await expect(prompt).toHaveText(followUp)
    await expect(draftPreview.getByRole('textbox')).toHaveValue('')
    await draftPreview.getByRole('textbox').fill('Only in this preview.')
    await button(draftPreview, 'Back in preview').click()
  }
  await button(draftPreview, 'Close preview').click()
  expect(await stored()).toEqual(before)
  await page.getByRole('link', { name: 'All flows', exact: true }).click()
}
