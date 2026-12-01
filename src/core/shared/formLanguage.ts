export const formLanguages = ['en-US', 'es-US'] as const
export type FormLanguage = typeof formLanguages[number]
export type SpanishTranslations = Record<string, string>

export const languageLabels = { 'en-US': 'English', 'es-US': 'Spanish' } satisfies Record<FormLanguage, string>

export function browserFormLanguage(preferences: readonly string[]): FormLanguage {
  for (const preference of preferences) {
    const language = preference.toLowerCase().split('-')[0]
    if (language === 'es') return 'es-US'
    if (language === 'en') return 'en-US'
  }
  return 'en-US'
}

export function spanishTranslationsIssue(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Choose valid Spanish translations.'
  for (const [key, text] of Object.entries(value)) {
    if (key.length > 1400 || typeof text !== 'string' || text.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
      return 'Spanish translations must be plain text of at most 1,000 characters.'
    }
  }
}
