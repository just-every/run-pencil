import { matrixRows } from '../../shared/matrix'
import { isOtherAnswer } from '../../shared/otherChoices'
import { displayCalendarDate } from '../../shared/dateFormat'
import { booleanAnswer } from './answerSummary'
import { displayContactAnswer } from '../../shared/contactAnswers'
import { isContactType } from './contactReports'

export function displayAnswer(value: unknown, questionType: string, settings: Record<string, unknown>, label: (id: unknown) => string) {
  if (questionType === 'signature') return 'Signed'
  if (questionType === 'file_upload') return `${value} ${value === 1 ? 'attachment' : 'attachments'}`
  if (isContactType(questionType)) return displayContactAnswer(questionType, value)
  if (questionType === 'date' && typeof value === 'string') return displayCalendarDate(value, settings)
  if (questionType === 'matrix') {
    const answers = value as Record<string, string | string[]>
    return matrixRows(settings).filter(row => Object.hasOwn(answers, row.id)).map(row => {
      const selected = answers[row.id]
      return `${row.label}: ${Array.isArray(selected) ? selected.map(label).join(', ') : label(selected)}`
    }).join('\n')
  }
  if (isOtherAnswer(value)) return value.choiceIds.map(id => `${label(id)}${id === settings.otherChoiceId ? `: ${value.otherText}` : ''}`).join('\n')
  if (['single_choice', 'multiple_choice', 'dropdown', 'priority'].includes(questionType)) return Array.isArray(value) ? value.map((id, index) => `${questionType === 'priority' ? `${index + 1}. ` : ''}${label(id)}`).join('\n') : label(value)
  if (questionType === 'yes_no') return booleanAnswer(value) ? 'Yes' : 'No'
  if (questionType === 'thumbs_rating') return booleanAnswer(value) ? 'Thumbs up' : 'Thumbs down'
  if (questionType === 'consent') {
    const accepted = booleanAnswer(value)
    if (!value || typeof value !== 'object' || !('statement' in value) || typeof value.statement !== 'string') throw new Error('Stored consent statement is missing')
    return `${accepted ? 'Accepted' : 'Declined'}\n${value.statement}`
  }
  return typeof value === 'string' ? value : JSON.stringify(value)
}
