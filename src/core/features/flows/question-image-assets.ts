import { ValidationError } from '../../shared/errors'
import type { LinkPreviewAssetStore } from '../../shared/linkPreview'
import { questionImage } from '../../shared/stepAccessibility'

export async function copyQuestionImages(steps: { questionSettingsJson?: string | null }[], assets: LinkPreviewAssetStore | undefined, workspaceId: string, sourceId: string, destinationId: string) {
  const copies = new Map<string, string>()
  for (const step of steps) {
    if (!step.questionSettingsJson) continue
    const settings = JSON.parse(step.questionSettingsJson)
    const image = questionImage(settings?.image)
    if (!image) continue
    if (!assets) throw new ValidationError('Question image storage is not configured.')
    let key = copies.get(image.key)
    if (!key) {
      key = await assets.copyImage(workspaceId, sourceId, destinationId, image.key, image.mime)
      copies.set(image.key, key)
    }
    step.questionSettingsJson = JSON.stringify({ ...settings, image: { ...image, key } })
  }
}
