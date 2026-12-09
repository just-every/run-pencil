import { brandColors } from '../features/brand/brand'

/** BRAND-001: a form's own brand. When set, its public pages show this name, line and accent instead of the installation's
 * brand (Settings → Brand), and never the installation's logo. Part of the published revision, so a draft change waits for Publish. */
export type FormBrand = { name: string; supportingLine: string; accent: string }
export const formBrandLimits = { nameCharacters: 100, supportingLineCharacters: 240 } as const
const unsafe = /[\u0000-\u001f\u007f<>]/

export function formBrandIssue(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'accent,name,supportingLine') return 'Choose a valid brand for this form.'
  const brand = value as FormBrand
  if (typeof brand.name !== 'string' || !brand.name.trim() || brand.name.length > formBrandLimits.nameCharacters || unsafe.test(brand.name)) return `Give this form's brand a plain name of 1–${formBrandLimits.nameCharacters} characters.`
  if (typeof brand.supportingLine !== 'string' || brand.supportingLine.length > formBrandLimits.supportingLineCharacters || unsafe.test(brand.supportingLine)) return `Use a plain supporting line of at most ${formBrandLimits.supportingLineCharacters} characters.`
  if (typeof brand.accent !== 'string') return 'Use an accent in #rrggbb format.'
  try { brandColors(brand.accent) } catch (error) { return (error as Error).message }
}
