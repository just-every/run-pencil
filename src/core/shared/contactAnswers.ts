import type { FormLanguage } from './formLanguage'
import { addressIssues, nameIssues, normalizeAddress, normalizeName } from './contactAddress'
import { currencyIssues, displayCurrency, normalizeCurrency } from './contactCurrency'
import { displayPhone, normalizePhone, phoneIssues } from './contactPhone'
import { contactText, invalidContactText, type AddressAnswer, type ContactFieldIssues, type CurrencyAnswer, type NameAnswer, type PhoneAnswer } from './contactSchemas'
export { contactAnswerObject } from './contactSchemas'

export const contactQuestionTypes = ['phone', 'postal_address', 'full_name', 'url', 'currency'] as const
export type ContactQuestionType = typeof contactQuestionTypes[number]

function englishContactFieldIssues(type: string, value: unknown): ContactFieldIssues {
  if (type === 'phone') return phoneIssues(value)
  if (type === 'postal_address') return addressIssues(value)
  if (type === 'full_name') return nameIssues(value)
  if (type === 'currency') return currencyIssues(value)
  if (type === 'url') {
    const message = 'Enter an absolute HTTP or HTTPS website URL, such as https://example.com.'
    if (typeof value !== 'string' || value.length > 2048 || invalidContactText(value) || !/^https?:\/\//i.test(value.trim()) || /\s/.test(value.trim())) return { url: message }
    try { const url = new URL(value.trim()); return ['http:', 'https:'].includes(url.protocol) && url.hostname ? {} : { url: message } } catch { return { url: message } }
  }
  return { _form: 'This question has no valid contact answer type.' }
}

const spanishContactIssues: Record<string, string> = {
  'Enter a valid US phone number, or an international number beginning with + and its country code.': 'Escribe un número de EE. UU. válido o un número internacional que empiece con + y el código del país.',
  'Enter an extension using up to 10 digits.': 'Escribe una extensión de hasta 10 dígitos.',
  'Enter a street address.': 'Escribe una dirección.',
  'Enter a city.': 'Escribe una ciudad.',
  'Enter text without line breaks or control characters.': 'Escribe texto sin saltos de línea ni caracteres de control.',
  'Choose a valid two-letter country code.': 'Elige un código de país válido de dos letras.',
  'Enter a valid two-letter US state or territory code.': 'Escribe un código válido de dos letras para un estado o territorio de EE. UU.',
  'Enter a five-digit ZIP or nine-digit ZIP+4.': 'Escribe un código ZIP de cinco dígitos o un ZIP+4 de nueve dígitos.',
  'Enter a given name.': 'Escribe un nombre.',
  'Enter a family name.': 'Escribe un apellido.',
  'Enter a name without line breaks or control characters.': 'Escribe un nombre sin saltos de línea ni caracteres de control.',
  'Enter a USD amount with no more than two decimal places, such as 123.45.': 'Escribe un importe en USD con un máximo de dos decimales, por ejemplo 123.45.',
  'Enter a USD amount within the supported range, with no more than two decimal places.': 'Escribe un importe en USD dentro del intervalo permitido, con un máximo de dos decimales.',
  'Enter an absolute HTTP or HTTPS website URL, such as https://example.com.': 'Escribe una URL completa que empiece con HTTP o HTTPS, por ejemplo https://example.com.',
  'Use only the fields defined for this question.': 'Usa solo los campos de esta pregunta.',
  'This question has no valid contact answer type.': 'Esta pregunta de contacto no tiene un tipo de respuesta válido.',
}

export function contactFieldIssues(type: string, value: unknown, language: FormLanguage = 'en-US'): ContactFieldIssues {
  const issues = englishContactFieldIssues(type, value)
  if (language === 'en-US') return issues
  return Object.fromEntries(Object.entries(issues).map(([field, issue]) =>
    [field, spanishContactIssues[issue] ?? 'Escribe un valor válido dentro del límite de caracteres.']))
}

export function contactAnswerIssue(type: string, value: unknown, language: FormLanguage = 'en-US'): string | undefined {
  return Object.values(contactFieldIssues(type, value, language))[0]
}

export function normalizeContactAnswer(type: string, value: unknown): unknown {
  const issue = contactAnswerIssue(type, value)
  if (issue) throw new Error(issue)
  if (type === 'phone') return normalizePhone(value as PhoneAnswer)
  if (type === 'postal_address') return normalizeAddress(value as AddressAnswer)
  if (type === 'full_name') return normalizeName(value as NameAnswer)
  if (type === 'currency') return normalizeCurrency(value as string | CurrencyAnswer)
  return new URL(contactText(value as string)).href
}

/** Retained answers must already be canonical; raw input belongs at admission. */
export function isCanonicalContactAnswer(type: string, value: unknown): boolean {
  if (contactAnswerIssue(type, value)) return false
  const normalized = normalizeContactAnswer(type, value)
  if (typeof normalized === 'string') return normalized === value
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const canonical = normalized as Record<string, unknown>, actual = value as Record<string, unknown>
  return Object.keys(canonical).length === Object.keys(actual).length && Object.entries(canonical).every(([key, item]) => actual[key] === item)
}

export function displayContactAnswer(type: string, value: unknown): string {
  const normalized = normalizeContactAnswer(type, value)
  if (type === 'phone') return displayPhone(normalized as PhoneAnswer)
  if (type === 'currency') return displayCurrency(normalized as CurrencyAnswer)
  if (type === 'full_name') {
    const name = normalized as NameAnswer
    return [name.given, name.middle, name.family, name.suffix].filter(Boolean).join(' ')
  }
  if (type === 'postal_address') {
    const address = normalized as AddressAnswer
    return [address.street, address.unit, [address.city, address.state, address.postalCode].filter(Boolean).join(', '), address.country].filter(Boolean).join('\n')
  }
  return normalized as string
}

const exportKeys: Record<ContactQuestionType, readonly string[]> = {
  phone: ['phone.number', 'phone.extension'],
  postal_address: ['address.street', 'address.unit', 'address.city', 'address.state', 'address.postalCode', 'address.country'],
  full_name: ['name.given', 'name.middle', 'name.family', 'name.suffix'],
  url: ['url'], currency: ['currency.currency', 'currency.minorUnits'],
}

/** Undefined asks only for the fixed CSV inventory, including optional parts. */
export function contactExportFields(type: string, value: unknown): Record<string, string | number> {
  const keys = exportKeys[type as ContactQuestionType]
  if (!keys) throw new Error('Unsupported contact export type.')
  if (value === undefined) return Object.fromEntries([...keys, 'formatted'].map(key => [key, '']))
  const normalized = normalizeContactAnswer(type, value)
  const fields: Record<string, string | number> = {}
  for (const key of keys) fields[key] = type === 'url' ? normalized as string : (normalized as Record<string, string | number>)[key.slice(key.indexOf('.') + 1)] ?? ''
  fields.formatted = displayContactAnswer(type, normalized)
  return fields
}
