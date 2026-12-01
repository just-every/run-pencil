import { z } from 'zod'

export const themeFonts = { serif: 'DM Serif Display', sans: 'DM Sans', custom: 'Uploaded font' } as const
export const themeScreens = ['welcome', 'question', 'completion'] as const
export const themePlacements = ['above', 'left', 'right', 'backdrop'] as const
export const themeAssetSlots = ['image', 'font'] as const
export const themeId = z.string().uuid()
export const themeImageMime = z.enum(['image/png', 'image/jpeg', 'image/webp'])
export const themeFontMime = z.literal('font/woff2')
export const themeAssetMime = z.union([themeImageMime, themeFontMime])
const color = z.string().regex(/^#[a-f0-9]{6}$/i).transform(value => value.toLowerCase())
const font = z.enum(['serif', 'sans', 'custom'])
const placement = z.enum(themePlacements)
const position = z.number().int().min(0).max(100)
const layout = z.object({ desktop: placement, phone: placement }).strict()

export const themeDesignSchema = z.object({
  questionFont: font, answerFont: font,
  question: color, answer: color, button: color, buttonText: color, background: color,
  brightness: z.number().int().min(-100).max(100), focalX: position, focalY: position,
  corners: z.enum(['square', 'soft', 'round']),
  layouts: z.object({ welcome: layout, question: layout, completion: layout }).strict(),
}).strict()

export type ThemeDesign = z.infer<typeof themeDesignSchema>
export type ThemeAssetSlot = typeof themeAssetSlots[number]
export type ThemeAsset = { key: string; mime: z.infer<typeof themeAssetMime> }
export type FormTheme = ThemeDesign & { image?: ThemeAsset; font?: ThemeAsset }
export type ThemeEntry = { id: string; name: string; version: number; appearance: FormTheme; forms: { id: string; title: string }[]; templates: string[] }

export function newThemeDesign(accent: string, accentText: string): ThemeDesign {
  return {
    questionFont: 'serif', answerFont: 'sans', question: '#1e2124', answer: '#1e2124',
    button: accent, buttonText: accentText, background: '#fbfaf6',
    brightness: 0, focalX: 50, focalY: 50, corners: 'soft',
    layouts: {
      welcome: { desktop: 'above', phone: 'above' },
      question: { desktop: 'above', phone: 'above' },
      completion: { desktop: 'above', phone: 'above' },
    },
  }
}
