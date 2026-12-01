import type { FormLanguage } from './formLanguage'
import { respondentString, type RespondentText } from './respondentText'
import { matrixAnswerIssue } from './matrix'
import { otherChoiceIssue } from './otherChoices'
import type { QuestionType } from './questionKinds'
import { contactQuestionTypes, contactAnswerIssue } from './contactAnswers'
import { scoreQuestionTypes, scoreAnswerIssue } from './scoreQuestions'
import { textAnswerIssue } from './textValidation'
import { dateFormat } from './dateFormat'
import { calendarDate, decimalPlaces, typeSettingsValid } from './questionTypes'
export type AnswerQuestion = {
  prompt: string
  questionType: QuestionType | null
  required: boolean
  questionSettings: Record<string, unknown> | null
}
export function isUnanswered(value: unknown) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const parts = Object.entries(value).filter(([key]) => key !== 'country')
    if (parts.every(([, part]) => typeof part === 'string' && !part.trim())) return true
  }
  return value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0)
}
export function answerIssue(step: AnswerQuestion, choiceIds: string[], value: unknown, text?: RespondentText, language: FormLanguage = 'en-US'): string | undefined {
  const spanish = language === 'es-US'
  if (isUnanswered(value)) {
    if (!step.required) return undefined
    const message = respondentString(text, 'requiredMessage')
    return text?.requiredMessage?.trim() ? message : `“${step.prompt}”: ${message}`
  }
  const settings = step.questionSettings ?? {}
  if (!typeSettingsValid(step.questionType, settings)) return (spanish ? 'La configuración de esta pregunta no es válida.' : 'This question has invalid settings.')
  if ((contactQuestionTypes as readonly string[]).includes(step.questionType ?? '')) return contactAnswerIssue(step.questionType!, value, language)
  if ((scoreQuestionTypes as readonly string[]).includes(step.questionType ?? '')) return scoreAnswerIssue(step.questionType!, value, language)
  switch (step.questionType) {
    case 'matrix': return matrixAnswerIssue(settings, choiceIds, value, step.required, language)
    case 'short_text':
    case 'long_text': return textAnswerIssue(step.questionType, settings, value, language)
    case 'email': return typeof value === 'string' && value.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? undefined : (spanish ? 'Escribe una dirección de correo electrónico válida.' : 'Enter a valid email address.')
    case 'dropdown':
    case 'single_choice': return otherChoiceIssue(step.questionType, settings, choiceIds, value, language)
    case 'multiple_choice': {
      return otherChoiceIssue(step.questionType, settings, choiceIds, value, language)
    }
    case 'yes_no': return typeof value === 'boolean' ? undefined : (spanish ? 'Elige Sí o No.' : 'Choose Yes or No.')
    case 'consent': return typeof value === 'boolean' && (!step.required || value) ? undefined : (spanish ? 'Debes dar tu consentimiento para continuar.' : 'Consent is required to continue.')
    case 'number': return typeof value === 'number' && Number.isFinite(value) && (settings.min === undefined || value >= (settings.min as number)) && (settings.max === undefined || value <= (settings.max as number)) && (settings.decimalPlaces === undefined || decimalPlaces(value) <= (settings.decimalPlaces as number)) ? undefined : (spanish ? 'Escribe un número dentro del intervalo y con la precisión indicados.' : 'Enter a number within the configured range and precision.')
    case 'date': return calendarDate(value) && (settings.earliest === undefined || value >= (settings.earliest as string)) && (settings.latest === undefined || value <= (settings.latest as string)) ? undefined : (spanish ? `Escribe una fecha válida en formato ${dateFormat(settings).label} dentro del intervalo indicado.` : `Enter a valid date in ${dateFormat(settings).label} format within the configured range.`)
    case 'nps': return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10 ? undefined : (spanish ? 'Elige un número entero del 0 al 10.' : 'Choose a whole-number score from 0 to 10.')
    case 'rating': {
      const min = typeof settings.min === 'number' ? settings.min : 1
      const max = typeof settings.max === 'number' ? settings.max : 5
      return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? undefined : (spanish ? `Elige un número entero del ${min} al ${max}.` : `Choose a whole-number rating between ${min} and ${max}.`)
    }
    case 'priority': return Array.isArray(value) && value.length === choiceIds.length && new Set(value).size === value.length && value.every((id) => typeof id === 'string' && choiceIds.includes(id)) ? undefined : (spanish ? 'Selecciona cada opción una vez, en orden de prioridad.' : 'Select every option once, in priority order.')
    default: return (spanish ? 'Esta pregunta no tiene un tipo de respuesta válido.' : 'This question has no valid answer type.')
  }
}
