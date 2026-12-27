// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, vi } from 'vitest'
import { contract } from '../src/test/contract'
import { api, type SavedResponseState } from '../src/core/app/api'
import { neutralBrand, publicBrandConfig } from '../src/core/features/brand'
import { linearTemplateStructure } from '../src/core/features/flows/templates'
import { resumedPublicFlow, validateSavedAnswers } from '../src/core/features/resuming/answers'
import { RespondentFlowPage } from '../src/core/features/responses/ui/RespondentFlowPage'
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
