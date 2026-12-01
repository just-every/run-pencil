import type { ChoiceOption, FlowStep } from '../../app/api'
import { imageChoicesSupported, ownsQuestionImage, questionImageReference, type QuestionImageAsset, type QuestionImageReference } from '../../shared/questionImages'
import { ValidationError } from '../../shared/errors'
import type { QuestionImageAssets } from './question-image-assets'

type ImageStep = Pick<FlowStep, 'id' | 'kind' | 'questionType'> & { questionSettings?: FlowStep['questionSettings'] }
type ImageChoice = { label: string; image?: QuestionImageReference | null }

function mediaPlacements(step: ImageStep, choices: ImageChoice[]) {
  return [
    { image: step.questionSettings?.image, label: 'Question image', supported: step.kind === 'question', stepId: step.id },
    ...choices.map(choice => ({
      image: choice.image ?? undefined, label: `Image for choice “${choice.label}”`,
      supported: step.kind === 'question' && imageChoicesSupported(step.questionType), stepId: step.id,
    })),
  ]
}

function imageIssue({ image, label, supported }: ReturnType<typeof mediaPlacements>[number], workspaceId?: string, available?: Map<string, QuestionImageAsset['mime']>) {
  if (image === undefined) return
  if (!supported) return `${label} is unavailable for this question type.`
  if (!questionImageReference(image)) return `${label} must be a PNG, JPEG or WebP uploaded to Pencil with valid alt text.`
  if (workspaceId && !ownsQuestionImage(workspaceId, image.key)) return `${label} must belong to this workspace.`
  if (workspaceId && !image.alt.trim()) return `${label} needs alt text.`
  if (available && available.get(image.key) !== image.mime) return `${label} is missing from storage. Upload it again or remove it.`
}

export function validateDraftQuestionImages(step: ImageStep, choices: ImageChoice[]) {
  const placements = mediaPlacements(step, choices)
  const issues = placements.flatMap(placement => {
    const reason = imageIssue(placement)
    return reason ? [{ stepId: placement.stepId, reason }] : []
  })
  if (issues.length) throw new ValidationError('Question image settings are invalid.', issues)
  return placements.map(placement => placement.image).filter(questionImageReference)
}

export async function questionImagePublicationIssues(steps: FlowStep[], choices: ChoiceOption[], workspaceId: string, assets?: QuestionImageAssets) {
  const choicesByStep = new Map<string, ChoiceOption[]>()
  for (const choice of choices) {
    if (!choice.image) continue
    const options = choicesByStep.get(choice.stepId) ?? []
    options.push(choice)
    choicesByStep.set(choice.stepId, options)
  }
  const placements = steps.flatMap(step => mediaPlacements(step, choicesByStep.get(step.id) ?? []))
  const images = placements.filter(placement => !imageIssue(placement, workspaceId)).map(placement => placement.image).filter(questionImageReference)
  const available = images.length && assets ? await assets.availableImages(workspaceId, images) : new Map<string, QuestionImageAsset['mime']>()
  return placements.flatMap(placement => {
    const reason = imageIssue(placement, workspaceId, available)
    return reason ? [{ stepId: placement.stepId, reason }] : []
  })
}
