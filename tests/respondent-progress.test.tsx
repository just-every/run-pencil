// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, vi } from 'vitest'
import { contract } from '../src/test/contract'
import { api, type SavedResponseState } from '../src/core/app/api'
import { neutralBrand, publicBrandConfig } from '../src/core/features/brand'
import { linearTemplateStructure } from '../src/core/features/flows/templates'
import { resumedPublicFlow, validateSavedAnswers } from '../src/core/features/resuming/answers'
import { RespondentFlowPage } from '../src/core/features/responses/ui/RespondentFlowPage'
import { ResumeFlowPage } from '../src/core/features/responses/ui/ResumeFlowPage'
import { presentFlow } from '../src/core/shared/presentationOrder'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const config = publicBrandConfig(neutralBrand, { productName: 'Pencil', organizationName: 'Studio', showPoweredByCredit: false })

// A saved group can open with a different first question on screen than in the published graph.
function projectRequest({ required = true, resumeByEmail = true, returning = true, olderSave = false } = {}) {
  const revision = { id: 'revision', number: 1, title: 'Project request', publishedAt: null, deadlineAt: null, targetCompletedResponses: null, policySnapshotJson: null }
  const graph = { ...linearTemplateStructure([
    { questionType: 'short_text', prompt: 'Project reference' },
    { questionType: 'short_text', prompt: 'Colour palette' },
    { questionType: 'short_text', prompt: 'Dimensions' },
  ], revision.id, new Date().toISOString()), rules: [] }
  const [reference, palette, dimensions] = graph.steps.map(step => step.stableId)
  graph.steps[1].required = required
  graph.steps[1].questionSettingsJson = JSON.stringify({ screen: { kind: 'group', title: 'Print details', randomize: true, questionIds: [palette, dimensions] } })
  const flow = presentFlow(resumedPublicFlow({ id: 'project', slug: 'project' }, revision, graph, false), { choices: {}, blocks: { [palette]: [dimensions, palette] } })
  const answers = [{ stepId: reference, value: 'Sunrise' }]
  const resume: Extract<SavedResponseState, { state: 'open' }> = {
    state: 'open', flow, answers, revisionId: revision.id, currentStepId: olderSave ? dimensions : palette,
    sessionId: 'offline', sessionToken: 'offline', loadTime: 'offline',
  }
  render(<RespondentFlowPage config={{ ...config, resumeByEmail }} slug="project" initialFlow={flow} resume={returning ? resume : undefined} />)
  return { graph, palette, dimensions, answers }
}

// Stop at the offline save boundary used by the classic pages journey. No delivery or link.
function offlineSaves(graph: Parameters<typeof validateSavedAnswers>[0], interruptFirst = false) {
  const saves: ReturnType<typeof validateSavedAnswers>[] = []
  vi.spyOn(api, 'saveResponse').mockImplementation(async (_, input) => {
    saves.push(validateSavedAnswers(graph, null, input.currentStepId, input.answers))
    if (interruptFirst && saves.length === 1) throw new Error('Save interrupted. Try again.')
    return { state: 'saved', expiresAt: '2030-01-01T00:00:00.000Z' }
  })
  return saves
}

function openSave() {
  fireEvent.click(screen.getByRole('button', { name: 'Save and finish later' }))
  const panel = within(screen.getByRole('region', { name: 'Save and finish later' }))
  const address = panel.getByRole('textbox')
  fireEvent.change(address, { target: { value: 'print@example.test' } })
  return { panel, address, save: () => fireEvent.click(panel.getByRole('button', { name: 'Email resume link' })) }
}

contract(['RESP-010', 'PART-002'], 'Enter in the save form belongs to that form and never advances or submits the project request', () => {
  projectRequest()
  const { panel, address } = openSave()
  expect(fireEvent.keyDown(address, { key: 'Enter' })).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(panel.getByRole('button', { name: 'Keep answering' }))
  expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Dimensions' }), { key: 'Enter' })).toBe(false)
  expect(screen.getByRole('alert').textContent).toBe('“Colour palette”: Please answer this question.')
})

contract(['FIELD-006', 'PART-002'], 'a partially filled shuffled group saves even when its first published question is still required', async () => {
  const { graph, answers, dimensions, palette } = projectRequest()
  const saves = offlineSaves(graph)
  fireEvent.change(screen.getByRole('textbox', { name: 'Dimensions' }), { target: { value: 'A3' } })
  const { panel, save } = openSave()
  save()
  expect((await panel.findByRole('status')).textContent).toContain('Your answers are saved')
  expect(saves[0]).toEqual([...answers, { stepId: dimensions, value: 'A3' }])
  expect(() => validateSavedAnswers(graph, null, palette, saves[0].slice(1))).toThrow(/required/)
})

contract(['RESP-010', 'PART-002'], 'a failed save can be retried and the confirmation only covers what was saved', async () => {
  const { graph, dimensions } = projectRequest()
  const saves = offlineSaves(graph, true)
  const field = screen.getByRole('textbox', { name: 'Dimensions' })
  fireEvent.change(field, { target: { value: 'A3' } })
  const { panel, save } = openSave()
  save()
  expect((await panel.findByRole('alert')).textContent).toContain('Save interrupted')
  expect(screen.getByDisplayValue('A3')).toBe(field)
  save()
  expect((await panel.findByRole('status')).textContent).toContain('Your answers are saved')
  expect(saves[1]).toEqual(saves[0])
  const attempts = vi.mocked(api.saveResponse).mock.calls
  expect(attempts[0][1].commandKey === attempts[1][1].commandKey).toBe(true)
  fireEvent.change(field, { target: { value: 'A4' } })
  expect(screen.queryByText(/Your answers are saved/)).toBeNull()
  expect(screen.getByRole('status').textContent).toContain('Save again')
  expect(saves).toHaveLength(2)
  const again = openSave()
  again.save()
  expect((await again.panel.findByRole('status')).textContent).toContain('Your answers are saved')
  expect(saves[2]).toContainEqual({ stepId: dimensions, value: 'A4' })
  expect(attempts[1][1].commandKey === attempts[2][1].commandKey).toBe(false)
})

contract(['RESP-010', 'PART-002'], 'a fresh visitor sees no save option when respondent delivery is unavailable', () => {
  projectRequest({ returning: false, resumeByEmail: false })
  expect(screen.getByRole('heading', { name: 'Project reference' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Save and finish later' })).toBeNull()
})

contract(['RESP-002', 'RESP-003', 'PART-002'], 'returning to an older save on a shuffled group does not skip its untouched optional questions', () => {
  projectRequest({ required: false, olderSave: true, resumeByEmail: false })
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('33')
  expect(screen.getByText('2 remaining')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Save and finish later' })).toBeNull()
})

function printOrder() {
  const revision = { id: 'original', number: 1, title: 'Print order', publishedAt: null, deadlineAt: null,
    targetCompletedResponses: null, policySnapshotJson: null }
  const graph = { ...linearTemplateStructure([
    { questionType: 'short_text', prompt: 'Your name' },
    { questionType: 'single_choice', prompt: 'Delivery method', labels: ['Deliver', 'Collect'] },
    { questionType: 'short_text', prompt: 'Delivery address' },
    { questionType: 'single_choice', prompt: 'Print', labels: ['Poster', 'Booklet'] },
  ], revision.id, new Date().toISOString()), rules: [] }
  const [name, method, address, print, done] = graph.steps.map(step => step.stableId)
  const [deliver, collect, poster] = graph.choices
  graph.steps[1].questionSettingsJson = JSON.stringify({ screen: { kind: 'page', title: 'Delivery', questionIds: [method, address] } })
  graph.steps[2].questionSettingsJson = JSON.stringify({ showWhen: { kind: 'test', stepId: method, operator: 'equals', value: deliver.stableId } })
  graph.steps[2].required = true
  graph.steps[3].prompt = `Choose a print for {{${name}}}`
  poster.label = `Poster for {{${name}}}`
  graph.steps[4].prompt = `Thank you, {{${name}}}!`
  graph.steps[4].helperText = `You chose {{${print}}}.`
  const flow = { ...resumedPublicFlow({ id: 'order', slug: 'order' }, revision, graph, false), reviewBeforeSubmit: true }
  const answers = validateSavedAnswers(graph, null, method, [{ stepId: name, value: 'Nell' }])
  const resume: Extract<SavedResponseState, { state: 'open' }> = {
    state: 'open', flow, answers, revisionId: revision.id, currentStepId: method,
    sessionId: 'offline', sessionToken: 'offline', loadTime: 'offline',
  }
  return { graph, flow, resume, name, method, address, print, done, collect, poster }
}

contract(['FIELD-008', 'PART-002', 'RESP-004', 'RESP-024', 'RSLT-002'], 'a revealed question counts once even when changing the delivery method removes its answer before Review', async () => {
  const { graph, flow, resume, name, method, address, print, done, collect, poster } = printOrder()
  const saves = offlineSaves(graph)
  const advance = vi.spyOn(api, 'advanceSession').mockResolvedValue(undefined)
  const submit = vi.spyOn(api, 'submitResponse').mockResolvedValue({ responseId: 'order-1', completionStepId: done, idempotent: false, disposition: 'released' })
  const page = render(<RespondentFlowPage config={config} slug="order" initialFlow={flow} resume={resume} />)
  expect(screen.queryByRole('textbox', { name: 'Delivery address' })).toBeNull()
  expect(advance).not.toHaveBeenCalled()
  const choose = (label: string) => fireEvent.click(screen.getByRole('radio', { name: label }))
  choose('Deliver')
  fireEvent.change(screen.getByRole('textbox', { name: 'Delivery address' }), { target: { value: '12 Fern Lane' } })
  choose('Collect')
  expect(screen.queryByRole('textbox', { name: 'Delivery address' })).toBeNull()
  choose('Deliver')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Delivery address' }).value).toBe('')
  choose('Collect')
  const { panel, save } = openSave()
  save()
  expect((await panel.findByRole('status')).textContent).toContain('Your answers are saved')
  expect(saves[0]).toEqual([{ stepId: name, value: 'Nell' }, { stepId: method, value: collect.stableId }])
  expect(advance.mock.calls.map(([, input]) => input.stepId)).toEqual([address])
  page.unmount()
  vi.spyOn(api, 'resumeResponse').mockResolvedValue({ ...resume, answers: saves[0] })
  render(<ResumeFlowPage config={config} slug="order" token="offline" />)
  expect(await screen.findByRole('radio', { name: 'Collect', checked: true })).toBeTruthy()
  expect(screen.queryByRole('textbox', { name: 'Delivery address' })).toBeNull()
  const next = screen.getByRole<HTMLButtonElement>('button', { name: 'Continue' })
  await waitFor(() => expect(next.disabled).toBe(false))
  fireEvent.click(next)
  fireEvent.click(await screen.findByRole('radio', { name: 'Poster for Nell' }))
  fireEvent.click(screen.getByRole('button', { name: 'Review answers' }))
  const review = within(await screen.findByRole('region', { name: 'Your answers' }))
  expect(review.getByText('Poster for Nell')).toBeTruthy()
  expect(review.queryByText(/Delivery address|Fern Lane/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Submit response' }))
  expect(await screen.findByRole('heading', { name: 'Thank you, Nell!' })).toBeTruthy()
  expect(screen.getByText('You chose Poster for Nell.')).toBeTruthy()
  expect(submit.mock.calls[0][1].answers).toEqual([
    { stepId: name, value: 'Nell' }, { stepId: method, value: collect.stableId }, { stepId: print, value: poster.stableId },
  ])
  expect(advance.mock.calls.map(([, input]) => input.stepId)).toEqual([address, print])
  expect(advance.mock.calls[0][1]).toEqual({ sessionId: resume.sessionId, sessionToken: resume.sessionToken, stepId: address })
  expect(JSON.stringify(advance.mock.calls)).not.toContain('Fern Lane')
})

contract(['FIELD-008', 'RSLT-002'], 'collecting a print without ever revealing the address records no visit to it', async () => {
  const { flow, resume, print } = printOrder()
  const advance = vi.spyOn(api, 'advanceSession').mockResolvedValue(undefined)
  render(<RespondentFlowPage config={config} slug="order" initialFlow={flow} resume={resume} />)
  fireEvent.click(screen.getByRole('radio', { name: 'Collect' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByRole('radio', { name: 'Poster for Nell' })).toBeTruthy()
  expect(advance.mock.calls.map(([, input]) => input.stepId)).toEqual([print])
})

contract(['PART-002', 'RESP-011', 'LOGIC-001'], 'reopening a completed save shows a whole receipt without attempting to fill missing answers', async () => {
  const { flow, done } = printOrder()
  vi.spyOn(api, 'resumeResponse').mockResolvedValue({ state: 'completed', flow, completionStepId: done })
  render(<ResumeFlowPage config={config} slug="order" token="offline" />)
  expect(await screen.findByRole('heading', { name: 'Thank you. Your response has been received.' })).toBeTruthy()
  expect(screen.queryByText(/You chose|{{|Nell/)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

contract(['PART-002', 'RESP-011'], 'a completed save keeps the published receipt when it needs no answers', async () => {
  const { flow, done } = printOrder()
  const completion = flow.steps.at(-1)!
  completion.prompt = 'Order received'
  completion.helperText = 'Collect your print on Friday.'
  vi.spyOn(api, 'resumeResponse').mockResolvedValue({ state: 'completed', flow, completionStepId: done })
  render(<ResumeFlowPage config={config} slug="order" token="offline" />)
  expect(await screen.findByRole('heading', { name: completion.prompt })).toBeTruthy()
  expect(screen.getByText(completion.helperText)).toBeTruthy()
})

contract(['PART-002', 'RESP-011'], 'a completed save keeps static instructions and replaces only the lines that need missing answers', async () => {
  const { flow, done } = printOrder()
  const completion = flow.steps.at(-1)!
  const resume = vi.spyOn(api, 'resumeResponse')
  const open = async (prompt: string, helperText: string) => {
    const steps = flow.steps.map(step => step.id === done ? { ...step, prompt, helperText } : step)
    resume.mockResolvedValueOnce({ state: 'completed', flow: { ...flow, steps }, completionStepId: done })
    const page = render(<ResumeFlowPage config={config} slug="order" token="offline" />)
    await screen.findByRole('heading', { name: /Order received|Thank you/ })
    return page
  }
  const first = await open(completion.prompt, 'Collect your print on Friday.')
  expect(screen.getByRole('heading').textContent).toBe('Thank you. Your response has been received.')
  expect(screen.getByText('Collect your print on Friday.')).toBeTruthy()
  first.unmount()
  const mixed = await open(completion.prompt, `${completion.helperText}\nCollect your print on Friday.`)
  expect(screen.getByText('Collect your print on Friday.')).toBeTruthy()
  expect(screen.queryByText(/You chose|\{\{|Nell/)).toBeNull()
  mixed.unmount()
  await open('Order received', completion.helperText!)
  expect(screen.getByRole('heading').textContent).toBe('Order received')
  expect(screen.getByText('Your response has been received.')).toBeTruthy()
})
