import type { ChoiceOption, FlowStep } from '../../app/api'
import { imageChoicesSupported, ownsQuestionImage, questionImageReference, type QuestionImageReference } from '../../shared/questionImages'
import { ValidationError } from '../../shared/errors'

type ImageStep = Pick<FlowStep, 'id' | 'kind' | 'questionType'> & { questionSettings?: FlowStep['questionSettings'] }
type ImageChoice = { label: string; image?: QuestionImageReference | null }

function imageIssues(step: ImageStep, choices: ImageChoice[], publicationWorkspace?: string) {
  const images = [
    { image: step.questionSettings?.image, label: 'Question image', supported: step.kind === 'question' },
    ...choices.map(choice => ({
      image: choice.image ?? undefined, label: `Image for choice “${choice.label}”`,
      supported: step.kind === 'question' && imageChoicesSupported(step.questionType),
    })),
  ]
  return images.flatMap(({ image, label, supported }) => {
    if (image === undefined) return []
    let reason: string | undefined
    if (!supported) reason = `${label} is unavailable for this question type.`
    else if (!questionImageReference(image)) reason = `${label} must be a PNG, JPEG or WebP uploaded to Pencil with valid alt text.`
    else if (publicationWorkspace && !ownsQuestionImage(publicationWorkspace, image.key)) reason = `${label} must belong to this workspace.`
    else if (publicationWorkspace && !image.alt.trim()) reason = `${label} needs alt text.`
    return reason ? [{ stepId: step.id, reason }] : []
  })
}

export function validateDraftQuestionImages(step: ImageStep, choices: ImageChoice[]) {
  const issues = imageIssues(step, choices)
  if (issues.length) throw new ValidationError('Question image settings are invalid.', issues)
  return [step.questionSettings?.image, ...choices.map(choice => choice.image)].filter(questionImageReference)
}

export function questionImagePublicationIssues(steps: FlowStep[], choices: ChoiceOption[], workspaceId: string) {
  const choicesByStep = new Map<string, ChoiceOption[]>()
  for (const choice of choices) {
    if (!choice.image) continue
    const options = choicesByStep.get(choice.stepId) ?? []
    options.push(choice)
    choicesByStep.set(choice.stepId, options)
  }
  return steps.flatMap(step => imageIssues(step, choicesByStep.get(step.id) ?? [], workspaceId))
}
