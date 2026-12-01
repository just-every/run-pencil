import manifest from '../../../seed.json' with { type: 'json' }

type QuestionImageMime = 'image/png' | 'image/jpeg' | 'image/webp'
export const questionImageLimits = manifest.limits.questionImages
export const questionImageTypes = questionImageLimits.mimeTypes as readonly QuestionImageMime[]
export const questionImageKey = /^question-images\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\/[a-f0-9]{64}$/
export const publicQuestionImagePath = '/api/public/question-images'

export type QuestionImageAsset = { key: string; mime: QuestionImageMime }
export type QuestionImageReference = QuestionImageAsset & { alt: string }

export function questionImageReference(value: unknown): value is QuestionImageReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const image = value as QuestionImageReference
  return Object.keys(image).length === 3 && typeof image.key === 'string' && questionImageKey.test(image.key)
    && questionImageTypes.includes(image.mime) && typeof image.alt === 'string' && image.alt.length <= questionImageLimits.altCharacters
}

export function imageChoicesSupported(type: string | null) {
  return type === 'single_choice' || type === 'multiple_choice'
}

export function draftQuestionImageUrl(key: string) {
  return `/api/app/question-images?key=${encodeURIComponent(key)}`
}

export function ownsQuestionImage(workspaceId: string, key: string) {
  return key.startsWith(`question-images/${workspaceId}/`)
}
