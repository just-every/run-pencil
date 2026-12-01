import type { FormLanguage } from './formLanguage'

export const scoreQuestionTypes = ['csat', 'ces', 'emoji_rating', 'thumbs_rating'] as const

const satisfaction = ['Very dissatisfied', 'Dissatisfied', 'Neither satisfied nor dissatisfied', 'Satisfied', 'Very satisfied']
const effort = ['Very difficult', 'Difficult', 'Somewhat difficult', 'Neither easy nor difficult', 'Somewhat easy', 'Easy', 'Very easy']

const satisfaccion = ['Muy insatisfecho', 'Insatisfecho', 'Ni satisfecho ni insatisfecho', 'Satisfecho', 'Muy satisfecho']
const esfuerzo = ['Muy difícil', 'Difícil', 'Algo difícil', 'Ni fácil ni difícil', 'Algo fácil', 'Fácil', 'Muy fácil']

export function scoreOptions(type: string, language: FormLanguage = 'en-US'): Array<{ value: number | boolean; label: string }> {
  const spanish = language === 'es-US'
  if (type === 'thumbs_rating') return [{ value: false, label: (spanish ? 'Pulgar abajo' : 'Thumbs down') }, { value: true, label: (spanish ? 'Pulgar arriba' : 'Thumbs up') }]
  const labels = type === 'csat' || type === 'emoji_rating' ? (spanish ? satisfaccion : satisfaction) : type === 'ces' ? (spanish ? esfuerzo : effort) : []
  return labels.map((label, index) => ({ value: index + 1, label }))
}

export function scoreAnswerIssue(type: string, value: unknown, language: FormLanguage = 'en-US') {
  if (!scoreOptions(type).some(option => option.value === value)) {
    if (language === 'es-US') return type === 'thumbs_rating' ? 'Elige pulgar abajo o pulgar arriba.' : `Elige un número entero del 1 al ${type === 'ces' ? 7 : 5}.`
    return type === 'thumbs_rating' ? 'Choose Thumbs down or Thumbs up.' : `Choose a whole-number score from 1 to ${type === 'ces' ? 7 : 5}.`
  }
  return undefined
}

export const scoreDescriptions: Record<string, string> = {
  csat: 'Satisfaction from 1 (very dissatisfied) to 5 (very satisfied). CSAT is the percentage of answered questions scored 4 or 5.',
  ces: 'Ease from 1 (very difficult) to 7 (very easy). CES is the mean of answered questions; a higher score means less effort.',
  emoji_rating: 'Five faces from very dissatisfied to very satisfied. Each answer keeps its number from 1 to 5.',
  thumbs_rating: 'Thumbs down or thumbs up, with neither selected initially.',
}
