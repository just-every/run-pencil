import { uploadSettingsSchema } from './fileUploads'
import { signatureConsentValid } from './signatures'
import { matrixSettingsValid } from './matrix'
import { consentQuestionPurposeValid } from './marketingConsent'
import { randomizableChoices } from './presentationOrder'
import { layoutSettingsValid } from './screenLayout'
import { choiceSettingsValid } from './otherChoices'
import { scoreQuestionTypes } from './scoreQuestions'
import { textSettingsValid } from './textValidation'
import { ratingSettingsValid } from './ratingScale'
import { dateDisplaySettingsValid } from './dateFormat'
import { questionVideoValid } from './questionVideo'
/** Dates are calendar values, never instants. */
export function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
}
export function decimalPlaces(value: number) {
  const [coefficient, exponent = '0'] = String(value).toLowerCase().split('e')
  return Math.max(0, (coefficient.split('.')[1]?.length ?? 0) - Number(exponent))
}
export function typeSettingsValid(type: string | null, settings: Record<string, unknown>) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false
  if (!layoutSettingsValid(settings)) return false
  if (settings.video !== undefined && (!type || !questionVideoValid(settings.video) || settings.screen !== undefined)) return false
  if(settings.randomizeChoices !== undefined && (typeof settings.randomizeChoices !== 'boolean' || !randomizableChoices(type)))return false
  const {screen: _screen, showWhen: _showWhen, randomizeChoices:_randomize, video: _video, image: _image, ...answerSettings} = settings
  settings = answerSettings
  const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= 1000
  if (type === 'short_text' || type === 'long_text') return textSettingsValid(type, settings)
  if (['single_choice', 'multiple_choice', 'dropdown'].includes(type ?? '')) return choiceSettingsValid(type!, settings)
  if (settings.otherChoiceId !== undefined || settings.noneChoiceId !== undefined || settings.otherValidation !== undefined) return false
  if ((scoreQuestionTypes as readonly string[]).includes(type ?? '')) return Object.keys(settings).length === 0
  if (type === 'file_upload') return uploadSettingsSchema.safeParse(settings.upload).success && Object.keys(settings).length === 1
  if (type === 'matrix') return matrixSettingsValid(settings)
  if (type === 'rating') return ratingSettingsValid(settings)
  if (type === 'nps') return ['lowLabel', 'highLabel'].every(key => settings[key] === undefined || text(settings[key]))
  if (type === 'number') return ['min', 'max'].every(key => settings[key] === undefined || (typeof settings[key] === 'number' && Number.isFinite(settings[key]))) && (settings.min === undefined || settings.max === undefined || (settings.min as number) <= (settings.max as number)) && (settings.decimalPlaces === undefined || (Number.isInteger(settings.decimalPlaces) && (settings.decimalPlaces as number) >= 0 && (settings.decimalPlaces as number) <= 15))
  if (type === 'date') return dateDisplaySettingsValid(settings) && ['earliest', 'latest'].every(key => settings[key] === undefined || calendarDate(settings[key])) && (settings.earliest === undefined || settings.latest === undefined || (settings.earliest as string) <= (settings.latest as string))
  if (type === 'signature') return signatureConsentValid(settings.statement) && Object.keys(settings).every(key => key === 'statement')
  if (type === 'consent') return text(settings.statement) && consentQuestionPurposeValid(settings.purpose) && Object.keys(settings).every(key => ['statement', 'purpose'].includes(key))
  return true
}
