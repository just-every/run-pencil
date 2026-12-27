// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect } from 'vitest'
import { contract } from '../src/test/contract'
import { ledgerChips } from '../src/core/features/results/ui/ledgerChips'
import { answerFilterQuestions, StructuredAnswerFilter } from '../src/core/features/results/ui/StructuredAnswerFilter'

afterEach(cleanup)

const current = { id: 'type', questionType: 'single_choice', prompt: 'Which brief?', choices: [
  { id: 'print', label: 'Art print' }, { id: 'web', label: 'Website' },
] }
const earlier = { ...current, prompt: 'Project type', choices: [
  { id: 'print', label: 'Poster' }, { id: 'web', label: 'Website' }, { id: 'wall', label: 'Mural' },
] }

contract(['LEDG-003', 'RSLT-005'], 'all revisions offer the labels that each choice matches, including retired choices', () => {
  const questions = answerFilterQuestions([current, earlier, { ...earlier, id: 'other' }])
  expect(questions.map(item => item.id)).toEqual(['type', 'other'])
  expect(questions[0].prompt).toBe('Which brief? / Project type')
  let selected: string | undefined
  render(<StructuredAnswerFilter question={questions[0]} onChange={value => { selected = value }} />)
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Any value', 'Art print / Poster', 'Website', 'Mural'])
  const choices = screen.getByRole('combobox')
  const chips = () => ledgerChips({
    filter: { answerStepId: current.id, answerValue: selected }, questions,
    hiddenFields: [], calculations: [], collectors: [], timeZone: 'UTC', onChange() {},
  })
  expect(chips()).toHaveLength(0)
  fireEvent.change(choices, { target: { value: 'print' } })
  expect(selected).toBe('print')
  expect(chips().map(chip => chip.label)).toEqual(['Answer: Which brief? / Project type'])
  fireEvent.change(choices, { target: { value: '' } })
  expect(chips()).toHaveLength(0)
})

contract('LEDG-003', 'a selected older choice is never displayed as Any value on a revision without it', () => {
  render(<StructuredAnswerFilter question={current} value="wall" onChange={() => {}} />)
  expect(screen.getByRole('option', { selected: true }).textContent).toBe('Unavailable in this revision')
})
