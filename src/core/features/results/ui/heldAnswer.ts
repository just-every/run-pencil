import type { QuestionReport } from '../../../app/api'
import { contactQuestionTypes, displayContactAnswer } from '../../../shared/contactAnswers'
import { isOtherAnswer } from '../../../shared/otherChoices'

/** What a held person answered, in the words the response ledger uses once they are released. */
export function heldAnswer(question: QuestionReport | undefined, value: unknown): string {
  const type = question?.questionType ?? null
  const label = (id: unknown) => {
    const choice = question?.choices.find(choice => choice.id === id)
    if (!choice) throw new Error('A retained answer is missing its published choice label')
    return choice.label
  }
  if (type && (contactQuestionTypes as readonly string[]).includes(type)) return displayContactAnswer(type, value)
  if (type === 'matrix') {
    const answers = value as Record<string, string | string[]>
    return (question?.summary.matrixRows ?? []).filter(row => Object.hasOwn(answers, row.id)).map(row => `${row.label}: ${[answers[row.id]].flat().map(label).join(', ')}`).join('\n')
  }
  if (isOtherAnswer(value)) return [...value.choiceIds.map(label), value.otherText].join('\n')
  if (['single_choice', 'multiple_choice', 'priority', 'dropdown'].includes(type ?? '')) return Array.isArray(value) ? value.map((id, index) => `${type === 'priority' ? `${index + 1}. ` : ''}${label(id)}`).join('\n') : label(value)
  if (type === 'yes_no' || type === 'thumbs_rating') {
    if (typeof value !== 'boolean') throw new Error('Invalid stored yes/no answer')
    return type === 'yes_no' ? value ? 'Yes' : 'No' : value ? 'Thumbs up' : 'Thumbs down'
  }
  if (type === 'consent') {
    if (!value || typeof value !== 'object' || !('accepted' in value) || typeof value.accepted !== 'boolean' || !('statement' in value) || typeof value.statement !== 'string') throw new Error('Stored consent statement is missing')
    return `${value.accepted ? 'Accepted' : 'Declined'}\n${value.statement}`
  }
  return typeof value === 'string' ? value : JSON.stringify(value)
}
