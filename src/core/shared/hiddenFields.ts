import type { QuizResult, QuizSettings } from './quiz'
import { quizSettingsIssue } from './quizValidation'
import { handoffSettingsIssue, type FormHandoff } from './formHandoff'
import { answerAlertsIssue, type AnswerAlertRule } from './answerAlerts'
import { responseEditsIssue, type ResponseEditSettings } from './responseEdits'
import { marketingSettingsIssue, type ConsentRecord, type MarketingOptIn } from './marketingConsent'
import { respondentTextIssue, type RespondentText } from './respondentText'
import { confirmationSettingsIssue, type ConfirmationSettings } from './confirmationSettings'
import { prefillSettingsIssue, type PrefillMapping, type PrefillMarker } from './knownDataPrefill'
import { approvedOrigin } from './completionRedirect'
import { calculationsShape } from './calculationValidation'
import type { Calculation } from './calculations'
import manifest from '../../../seed.json' with { type: 'json' }
import { calendarDate } from './questionTypes'
import type { FlowStep } from '../app/api'
import { linkPreviewIssue, type LinkPreviewSettings } from './linkPreview'
import { responseQualityIssue, type ResponseQualitySettings } from './responseQuality'

export type HiddenField = { id: string; name: string; type: 'text' | 'number' | 'email' | 'date' | 'boolean'; category: 'plain' | 'campaign' | 'identifying' | 'click_id' }
export type FormSettings = { handoff?: FormHandoff; quiz?: QuizSettings; partialResponses?: boolean; responseQuality?: ResponseQualitySettings; answerAlerts?: AnswerAlertRule[]; responseEdits?: ResponseEditSettings; googleSheets?:boolean; marketing?: MarketingOptIn; text?: RespondentText; confirmation?: ConfirmationSettings; prefill?: PrefillMapping[]; linkPreview?: LinkPreviewSettings; reviewBeforeSubmit?: boolean; access?: {id:string;mode:'password'|'email'|'signed'}; redirectOrigins?: string[]; statementOrigins?: string[]; calculations?: Calculation[]; hiddenFields: HiddenField[]; identityMode: 'anonymous' | 'identified' }
export type ResponseContext = { quiz?: QuizResult; consents?: ConsentRecord[]; prefill?: Record<string,PrefillMarker>; presentedOrder?: import('./presentationOrder').PresentationOrder; verifiedEmail?:string; verifiedSubject?:string; calculations?: Record<string,number|string|null>; hidden: Record<string, string | number | boolean>; discarded: number; identityMode: 'anonymous' | 'identified' }
const reserved = new Set(['identity','collector','resume','source','challenge','kiosk','__proto__','constructor','prototype'])
export const hiddenFieldLimits = manifest.limits.hiddenFields

export function formSettings(json?: string | null): FormSettings {
  const value = JSON.parse(json ?? '{}') as Partial<FormSettings>
  return { ...(value.handoff ? {handoff:value.handoff} : {}), ...(value.quiz !== undefined ? { quiz: value.quiz } : {}), ...(value.partialResponses !== undefined ? {partialResponses:value.partialResponses} : {}), ...(value.responseQuality !== undefined ? {responseQuality:value.responseQuality} : {}), ...(value.answerAlerts?{answerAlerts:value.answerAlerts}:{}), ...(value.responseEdits?{responseEdits:value.responseEdits}:{}), ...(value.googleSheets!==undefined?{googleSheets:value.googleSheets}:{}), ...(value.marketing !== undefined ? {marketing:value.marketing} : {}), ...(value.text !== undefined ? {text:value.text} : {}), ...(value.confirmation !== undefined ? {confirmation:value.confirmation} : {}), ...(value.prefill !== undefined ? {prefill:value.prefill} : {}), ...(value.linkPreview !== undefined ? {linkPreview:value.linkPreview} : {}), ...(value.reviewBeforeSubmit !== undefined ? {reviewBeforeSubmit:value.reviewBeforeSubmit} : {}), ...(value.access ? {access:value.access} : {}), ...(value.redirectOrigins ? {redirectOrigins:value.redirectOrigins} : {}), ...(value.statementOrigins ? {statementOrigins:value.statementOrigins} : {}), calculations:value.calculations ?? [], hiddenFields: value.hiddenFields ?? [], identityMode: value.identityMode ?? 'anonymous' }
}
export function hiddenSettingsIssue(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Choose valid hidden-field settings.'
  if (Object.keys(value).some(key=>!['handoff','quiz','partialResponses','responseQuality','answerAlerts','responseEdits','googleSheets','marketing','text','confirmation','prefill','hiddenFields','identityMode','calculations','redirectOrigins','statementOrigins','access','reviewBeforeSubmit','linkPreview'].includes(key))) return 'Unknown form setting.'
  const settings = value as FormSettings
  const quizIssue = quizSettingsIssue(settings.quiz); if (quizIssue) return quizIssue
  const handoffIssue = handoffSettingsIssue(settings.handoff); if (handoffIssue) return handoffIssue
  const qualityIssue = responseQualityIssue(settings.responseQuality); if (qualityIssue) return qualityIssue
  if(settings.googleSheets!==undefined&&typeof settings.googleSheets!=='boolean')return 'Choose whether Google Sheets is disclosed.'
  const alertIssue=answerAlertsIssue(settings.answerAlerts); if(alertIssue)return alertIssue
  if (settings.partialResponses !== undefined && typeof settings.partialResponses !== 'boolean') return 'Choose whether to keep partial responses.'
  const editIssue=responseEditsIssue(settings.responseEdits); if(editIssue)return editIssue
  const marketingIssue=marketingSettingsIssue(settings.marketing); if(marketingIssue)return marketingIssue
  const textIssue=respondentTextIssue(settings.text); if(textIssue)return textIssue
  const confirmationIssue=confirmationSettingsIssue(settings.confirmation); if(confirmationIssue)return confirmationIssue
  const prefillIssue = prefillSettingsIssue(settings.prefill); if (prefillIssue) return prefillIssue
  if (settings.linkPreview !== undefined) { const issue = linkPreviewIssue(settings.linkPreview); if (issue) return issue }
  if (settings.reviewBeforeSubmit !== undefined && typeof settings.reviewBeforeSubmit !== 'boolean') return 'Choose whether respondents review before submitting.'
  if(settings.access !== undefined && (!settings.access || Object.keys(settings.access).sort().join(',')!=='id,mode' || !/^[A-Za-z0-9_-]{1,256}$/.test(settings.access.id) || !['password','email','signed'].includes(settings.access.mode)))return 'Choose a valid access requirement.'
  if (settings.statementOrigins !== undefined && (!Array.isArray(settings.statementOrigins) || settings.statementOrigins.length > 20 || settings.statementOrigins.some(origin => typeof origin !== 'string' || !approvedOrigin(origin)) || new Set(settings.statementOrigins).size !== settings.statementOrigins.length)) return 'Approve at most 20 distinct HTTPS origins for statement links and images, without paths or credentials.'
  if (settings.redirectOrigins !== undefined && (!Array.isArray(settings.redirectOrigins) || settings.redirectOrigins.length > 20 || settings.redirectOrigins.some(origin => typeof origin !== 'string' || !approvedOrigin(origin)) || new Set(settings.redirectOrigins).size !== settings.redirectOrigins.length)) return 'Approve at most 20 distinct HTTPS origins, without paths or credentials.'
  if (settings.calculations !== undefined && !calculationsShape(settings.calculations)) return 'Calculations need valid typed expressions within the configured limits.'
  if (!['anonymous','identified'].includes(settings.identityMode) || !Array.isArray(settings.hiddenFields) || settings.hiddenFields.length > hiddenFieldLimits.perRevision) return 'Choose an identity mode and at most 20 hidden fields.'
  for (const field of settings.hiddenFields) {
    if (!field || typeof field !== 'object' || typeof field.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(field.id) || typeof field.name !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(field.name) || reserved.has(field.name)) return 'Each hidden field needs a stable ID and a distinct lowercase parameter name (letters, numbers and underscores). Collection and resume parameter names are reserved.'
    if (!['text','number','email','date','boolean'].includes(field.type) || !['plain','campaign','identifying','click_id'].includes(field.category)) return `Hidden field ${field.name} needs a valid type and purpose.`
    if (Object.keys(field).some(key=>!['id','name','type','category'].includes(key))) return 'Unknown hidden-field setting.'
    if (field.type === 'email' && field.category !== 'identifying') return `Email field ${field.name} must be declared identifying.`
    if (['fbclid','gclid','gbraid','wbraid','ga_client_id'].includes(field.name) && field.category !== 'click_id') return `${field.name} must be declared a click ID.`
  }
  if (new Set(settings.hiddenFields.map(field => field.id)).size !== settings.hiddenFields.length || new Set(settings.hiddenFields.map(field => field.name)).size !== settings.hiddenFields.length) return 'Hidden field IDs and parameter names must be distinct.'
}
export function hiddenPublicationIssues(settings: FormSettings) {
  return settings.hiddenFields.filter(field => settings.identityMode === 'anonymous' && field.category === 'identifying').map(field => ({ stepId: `hidden:${field.id}`, reason: `Identifying field ${field.name} requires identified public links. Change the identity mode or remove the field.` }))
}
export function hiddenValue(field: HiddenField, raw: unknown): string | number | boolean | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') return undefined
  const text = String(raw).trim().normalize('NFC')
  if (!text || text.length > hiddenFieldLimits.textCharacters || /\*\|[^|]+\|\*|\{[^}]*\}|%%[^%]+%%/.test(text)) return undefined
  if (field.type === 'text') return text
  if (field.type === 'number') return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(text) && Number.isFinite(Number(text)) ? Number(text) : undefined
  if (field.type === 'boolean') return text === 'true' ? true : text === 'false' ? false : undefined
  if (field.type === 'date') return calendarDate(text) ? text : undefined
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text) ? text : undefined
}
/** Parameters are unverified respondent input. No value enters session metrics. */
export function normalizeHidden(settings: FormSettings, raw: Record<string, unknown>): ResponseContext {
  const hidden: ResponseContext['hidden'] = Object.create(null)
  let discarded = 0
  for (const [name, candidate] of Object.entries(raw)) {
    const field = settings.hiddenFields.find(field => field.name === name)
    const value = field && hiddenValue(field, candidate)
    if (!field || value === undefined || settings.identityMode === 'anonymous' && ['identifying','click_id'].includes(field.category)) { discarded++; continue }
    hidden[field.id] = value
  }
  return { hidden, discarded, identityMode: settings.identityMode }
}
export function hiddenOperands(fields: HiddenField[]): FlowStep[] {
  return fields.map(field => ({ id: `hidden:${field.id}`, position: -1, kind: 'question', questionType: field.type === 'text' ? 'short_text' : field.type === 'boolean' ? 'yes_no' : field.type, prompt: `Hidden: ${field.name}`, helperText: null, required: false, nextStepId: null, questionSettings: null }))
}
export function hiddenAnswers(context: Pick<ResponseContext,'hidden'>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(context.hidden ?? {}).map(([id,value]) => [`hidden:${id}`,value]))
}
