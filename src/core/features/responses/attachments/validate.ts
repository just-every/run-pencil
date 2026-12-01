import { uploadLimits, uploadMimeLabels, uploadSettingsSchema } from '../../../shared/fileUploads'
import { matchesUploadSignature } from '../../../shared/upload-content.mjs'
import { ValidationError } from '../../../shared/errors'
import { questionSettings, type StoredStep } from '../../flows'
import type { AnswerInput } from '../path'

export type AttachmentInput = { stepId: string; file: File }
export type ValidatedAttachment = { stepId: string; name: string; mime: string; bytes: Uint8Array }

export async function validateAttachments(steps: StoredStep[], answers: AnswerInput[], uploads: AttachmentInput[]) {
  if (uploads.length > uploadLimits.filesPerResponse || uploads.reduce((total, { file }) => total + file.size, 0) > uploadLimits.bytesPerResponse) {
    throw new ValidationError('These attachments exceed the total file limit for a response.')
  }
  const byId = new Map(steps.filter(step => step.questionType === 'file_upload').map(step => [step.stableId, step]))
  const files: ValidatedAttachment[] = []
  for (const answer of answers) {
    const step = byId.get(answer.stepId)
    if (!step) continue
    const received = uploads.filter(file => file.stepId === step.stableId)
    const limits = uploadSettingsSchema.parse(questionSettings(step, []).value.upload)
    const reject = (reason: string) => new ValidationError(`“${step.prompt}”: ${reason}`, [{ stepId: step.stableId, reason }])
    if (!received.length || received.length !== answer.value || received.length > limits.maxFiles) throw reject('Select the files for this answer again.')
    for (const { file } of received) {
      if (!file.size || file.size > limits.maxBytes) throw reject('A file is empty or exceeds the maximum size for this question.')
      if (!limits.mimeTypes.includes(file.type)) throw reject(`Choose a ${limits.mimeTypes.map(type => uploadMimeLabels[type]).join(', ')} file.`)
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!matchesUploadSignature(file.type, bytes)) throw reject('A file’s contents do not match its declared type.')
      const name = file.name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim()
      const displayName = Array.from(name).slice(0, 180).join('') || 'attachment'
      files.push({ stepId: step.stableId, name: displayName, mime: file.type, bytes })
    }
  }
  if (files.length !== uploads.length) throw new ValidationError('An attachment is outside the selected response path.')
  return files
}
