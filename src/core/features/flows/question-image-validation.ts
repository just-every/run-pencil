import type { FlowStep } from '../../app/api'
import { imageChoicesSupported, questionImageReference, type QuestionImageReference } from '../../shared/questionImages'
import { ValidationError } from '../../shared/errors'

type ImageStep = Pick<FlowStep, 'id' | 'kind' | 'questionType'> & { questionSettings?: FlowStep['questionSettings'] }
type ImageChoice = { label: string; image?: QuestionImageReference | null }

export function questionImageIssues(step: ImageStep, choices: ImageChoice[], publishing: boolean) {
  const images = [
    { image: step.questionSettings?.image, label: 'Question image', supported: step.kind === 'question' },
    ...choices.map(choice => ({
      image: choice.image ?? undefined, label: `Image for choice “${choice.label}”`,
      supported: step.kind === 'question' && imageChoicesSupported(step.questionType),
    })),
  ]
  return images.flatMap(({ image, label, supported }) => {
    if (image === undefined) return []
    const reason = !supported ? `${label} is unavailable for this question type.`
      : !questionImageReference(image) ? `${label} must be a PNG, JPEG or WebP uploaded to Pencil with valid alt text.`
        : publishing && !image.alt.trim() ? `${label} needs alt text.` : undefined
    return reason ? [{ stepId: step.id, reason }] : []
  })
}

export function validateDraftQuestionImages(step: ImageStep, choices: ImageChoice[]) {
  const issues = questionImageIssues(step, choices, false)
  if (issues.length) throw new ValidationError('Question image settings are invalid.', issues)
  return [step.questionSettings?.image, ...choices.map(choice => choice.image)].filter(questionImageReference)
}
