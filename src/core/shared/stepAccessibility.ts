import { contrastRatio } from '../features/brand/brand'
import { previewImageKey } from './linkPreview'
import { questionVideoValid } from './questionVideo'

export const questionImageAltLimit = 300
export const questionAccentBackground = '#ffffff'
export const questionAccentMinimum = 4.5
export const hexColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export type QuestionImage = { key: string; mime: string; alt: string }

export function questionImage(value: unknown): QuestionImage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { key, mime, alt } = value as Partial<QuestionImage>
  if (Object.keys(value).length !== 3 || typeof key !== 'string' || !previewImageKey(key)) return
  if (typeof mime !== 'string' || !['image/png', 'image/jpeg', 'image/webp'].includes(mime)) return
  if (typeof alt !== 'string' || alt.length > questionImageAltLimit) return
  return { key, mime, alt }
}

export function questionAccentStyle(accent: unknown) {
  if (!hexColor(accent) || contrastRatio(accent, questionAccentBackground) < questionAccentMinimum) return
  return { color: accent, backgroundColor: questionAccentBackground }
}

type CheckStep = { id: string; questionType?: string | null; questionSettings?: Record<string, unknown> | null }
type Field = 'image-alt' | 'accent' | 'matrix' | 'choices' | 'video'
export type StepAccessibilityIssue = { stepId: string; field: Field; reason: string; blocking: boolean }

export function stepAccessibilityIssues(steps: readonly CheckStep[], choices: readonly { stepId: string }[]): StepAccessibilityIssue[] {
  const counts = new Map<string, number>()
  for (const choice of choices) counts.set(choice.stepId, (counts.get(choice.stepId) ?? 0) + 1)
  return steps.flatMap(step => {
    const issues: StepAccessibilityIssue[] = []
    const add = (field: Field, reason: string, blocking = true) => issues.push({ stepId: step.id, field, reason, blocking })
    const settings = step.questionSettings
    if (settings?.image !== undefined && !questionImage(settings.image)?.alt.trim()) {
      add('image-alt', 'Add alt text that describes the question image.')
    }
    if (hexColor(settings?.promptAccent)) {
      const ratio = contrastRatio(settings.promptAccent, questionAccentBackground)
      if (ratio < questionAccentMinimum) add('accent', `Question text against white has ${ratio.toFixed(2)}:1 contrast. Choose an accent with at least 4.5:1 contrast.`)
    } else if (settings?.promptAccent !== undefined) {
      add('accent', 'Enter a question accent in #rrggbb format.')
    }
    if (step.questionType === 'matrix' && Array.isArray(settings?.matrixRows) &&
      settings.matrixRows.some(row => typeof row?.label !== 'string' || !row.label.trim())) {
      add('matrix', 'Give every matrix row a label.')
    }
    if ((counts.get(step.id) ?? 0) > 20) add('choices', 'This question has more than 20 choices. Consider shortening the list.', false)
    if (questionVideoValid(settings?.video)) add('video', 'Check that the video has accurate captions and that any essential visual information is also described.', false)
    return issues
  })
}
