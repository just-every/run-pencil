import type { ChoiceOption, FlowStep, PublicFlow } from '../../app/api'
import { remapAnswerRecall } from '../../shared/answerRecall'
import { ValidationError } from '../../shared/errors'
import type { FormLanguage, SpanishTranslations } from '../../shared/formLanguage'
import type { FormSettings } from '../../shared/hiddenFields'
import { marketingWordingLimit } from '../../shared/marketingConsent'
import { matrixRows } from '../../shared/matrix'
import { spanishRespondentText, respondentTextLimits, type RespondentTextKey } from '../../shared/respondentText'
import { screenLayout } from '../../shared/screenLayout'

type Key = ['step', string, string] | ['choice', string, string] | ['form', string]
type Text = (key: Key, source: string, label: string, max?: number) => string
type FormContent = Pick<PublicFlow, 'steps' | 'choices' | 'formSettings'>

export type TranslationField = { key: string; source: string; label: string; max: number; stepId: string }

export function translatedFormSettings(settings: FormSettings, language: FormLanguage): FormSettings {
  if (language !== 'es-US' || !settings.spanish) return settings
  const spanish = settings.spanish
  return translateSettings(settings, (key, source) => spanish[JSON.stringify(key)]?.trim() || source, true)
}

function translateSettings(settings: FormSettings, text: Text, localize = false): FormSettings {
  const respondentText = { ...spanishRespondentText }
  for (const [key, source] of Object.entries(settings.text ?? {})) {
    if (source.trim()) {
      const field = key as RespondentTextKey
      const limit = key.endsWith('Label') ? respondentTextLimits.labelCharacters : respondentTextLimits.messageCharacters
      respondentText[field] = text(['form', key], source, 'Respondent text · ' + respondentTextLabels[field], limit)
    }
  }
  if (localize) settings = { ...settings, text: respondentText }
  return settings.marketing ? { ...settings, marketing: {
    ...settings.marketing,
    wording: text(['form', 'marketing'], settings.marketing.wording, 'Marketing opt-in', marketingWordingLimit),
  } } : settings
}

const respondentTextLabels: Record<RespondentTextKey, string> = {
  startLabel: 'Start button',
  nextLabel: 'Next button',
  submitLabel: 'Submit button',
  closedMessage: 'Closed-form message',
  limitMessage: 'Response-limit message',
  progressText: 'Progress text',
  requiredMessage: 'Required-answer message',
}

function translateStep(step: FlowStep, text: Text): FlowStep {
  const label = (name: string) => `${step.position + 1}. ${name}`
  const field = (key: string, source: string, name: string, max?: number) =>
    text(['step', step.id, key], source, label(name), max)
  const settings = step.questionSettings ? { ...step.questionSettings } : null
  if (settings) {
    const layout = screenLayout(step)
    if (layout) settings.screen = {
      ...layout,
      title: field('screenTitle', layout.title, 'Screen title', 200),
      description: layout.description?.trim() ? field('screenDescription', layout.description, 'Screen description') : layout.description,
    }
    const labels = [
      ['lowLabel', 'Low scale label', 100],
      ['middleLabel', 'Middle scale label', 100],
      ['highLabel', 'High scale label', 100],
      ['validationMessage', 'Validation message', 1000],
      ['statement', 'Consent statement', 1000],
    ] as const
    for (const [key, name, max] of labels) {
      const source = settings[key]
      if (typeof source === 'string' && source.trim()) settings[key] = field(key, source, name, max)
    }
    const other = settings.otherValidation as Record<string, unknown> | undefined
    if (typeof other?.validationMessage === 'string' && other.validationMessage.trim()) {
      settings.otherValidation = { ...other, validationMessage: field('otherValidationMessage', other.validationMessage, 'Other validation message') }
    }
    if (step.questionType === 'matrix') settings.matrixRows = matrixRows(settings).map((row, index) => ({
      ...row,
      label: field(`matrixRow:${row.id}`, row.label, `Matrix row ${index + 1}`, 300),
    }))
  }
  return {
    ...step, questionSettings: settings,
    prompt: field('prompt', step.prompt, 'Prompt'),
    helperText: step.helperText?.trim() ? field('helperText', step.helperText, 'Helper text') : step.helperText,
  }
}

function translateChoice(choice: ChoiceOption, position: number, text: Text) {
  return { ...choice, label: text(['choice', choice.stepId, choice.id], choice.label, `${position + 1}. Choice ${choice.position + 1}`, 300) }
}

export function translationFields(flow: FormContent): TranslationField[] {
  const fields: TranslationField[] = []
  const collect: Text = (key, source, label, max = 1000) => {
    fields.push({ key: JSON.stringify(key), source, label, max, stepId: key[0] === 'form' ? 'translation:es-US' : key[1] })
    return source
  }
  if (flow.formSettings) translateSettings(flow.formSettings, collect)
  const choices = new Map<string, ChoiceOption[]>()
  for (const choice of flow.choices) {
    const options = choices.get(choice.stepId)
    if (options) options.push(choice)
    else choices.set(choice.stepId, [choice])
  }
  for (const step of flow.steps) {
    translateStep(step, collect)
    for (const choice of choices.get(step.id) ?? []) translateChoice(choice, step.position, collect)
  }
  return fields
}

export function translationPublication(flow: FormContent) {
  const spanish = flow.formSettings?.spanish
  const issues: Array<{ stepId: string; reason: string }> = []
  if (!spanish) return { issues, spanish }
  const retained: SpanishTranslations = {}
  for (const field of translationFields(flow)) {
    const translated = spanish[field.key]?.trim()
    if (!translated) issues.push({ stepId: field.stepId, reason: `Spanish translation missing for ${field.label.toLowerCase()} (“${field.source.slice(0, 80)}”).` })
    else if (field.key.startsWith('["form",') && /[<>]/.test(translated)) issues.push({ stepId: field.stepId, reason: `Spanish translation for ${field.label.toLowerCase()} must be plain text without markup.` })
    else if (translated.length > field.max) issues.push({ stepId: field.stepId, reason: `Spanish translation for ${field.label.toLowerCase()} exceeds ${field.max} characters.` })
    else retained[field.key] = translated
  }
  return { issues, spanish: retained }
}

export function localizedStep(step: FlowStep, spanish: SpanishTranslations | undefined, language: FormLanguage) {
  return language === 'es-US' && spanish ? translateStep(step, (key, source) => spanish[JSON.stringify(key)] ?? source) : step
}

export function responseLanguage(settings: FormSettings, requested?: FormLanguage): FormLanguage | undefined {
  if (requested === 'es-US' && !settings.spanish) throw new ValidationError('Spanish is not available on this published revision.')
  return settings.spanish ? requested ?? 'en-US' : undefined
}

export function localizedFlow<T extends FormContent>(flow: T, language: FormLanguage): T {
  const spanish = flow.formSettings?.spanish
  if (language !== 'es-US' || !spanish) return flow
  const text: Text = (key, source) => spanish[JSON.stringify(key)]?.trim() || source
  return {
    ...flow,
    formSettings: translatedFormSettings(flow.formSettings!, language),
    steps: flow.steps.map(step => translateStep(step, text)),
    choices: flow.choices.map(choice => translateChoice(choice, 0, text)),
  }
}

export function remapTranslations(spanish: SpanishTranslations, steps: ReadonlyMap<string, string>, choices: ReadonlyMap<string, string>): SpanishTranslations {
  return Object.fromEntries(Object.entries(spanish).flatMap(([key, text]) => {
    const parsed = parseTranslationKey(key)
    if (!parsed) return []
    const value = remapAnswerRecall(text, steps)
    if (parsed[0] === 'form') return [[key, value]]
    const stepId = steps.get(parsed[1])
    if (!stepId) return []
    const id = parsed[0] === 'step' ? parsed[2] : choices.get(parsed[2])
    return id ? [[JSON.stringify([parsed[0], stepId, id]), value]] : []
  }))
}

function parseTranslationKey(key: string): Key | undefined {
  try {
    const parts: unknown = JSON.parse(key)
    if (!Array.isArray(parts) || parts.some(part => typeof part !== 'string')) return undefined
    if ((parts[0] === 'form' && parts.length === 2) || (['step', 'choice'].includes(parts[0]) && parts.length === 3)) return parts as Key
  } catch { return undefined }
}
