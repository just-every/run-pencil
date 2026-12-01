import { recordingSettingsSchema } from '../../../shared/recordings'
import { webmRecordingSeconds } from '../../../shared/webm-recording.mjs'
import { isAttachmentQuestion, uploadLimits, uploadMimeLabels, uploadSettingsSchema } from '../../../shared/fileUploads'
import { matchesUploadSignature } from '../../../shared/upload-content.mjs'
import { ValidationError } from '../../../shared/errors'
import { questionSettings, type StoredStep } from '../../flows'
import type { AnswerInput } from '../path'

export type AttachmentInput = { stepId: string; file: File }
export type ValidatedAttachment = { stepId: string; name: string; mime: string; bytes: Uint8Array; transcribe: boolean }

export async function validateAttachments(steps: StoredStep[], answers: AnswerInput[], uploads: AttachmentInput[]) {
  if (uploads.length > uploadLimits.filesPerResponse || uploads.reduce((total, { file }) => total + file.size, 0) > uploadLimits.bytesPerResponse) {
    throw new ValidationError('These attachments exceed the total file limit for a response.')
  }
  const byId = new Map(steps.filter(step => isAttachmentQuestion(step.questionType)).map(step => [step.stableId, step]))
  const files: ValidatedAttachment[] = []
  for (const answer of answers) {
    const step = byId.get(answer.stepId)
    if (!step) continue
    const received = uploads.filter(file => file.stepId === step.stableId)
    const reject = (reason: string) => new ValidationError(`“${step.prompt}”: ${reason}`, [{ stepId: step.stableId, reason }])
    const settings = questionSettings(step, []).value
    if (step.questionType === 'recording') {
      const { mode, maxSeconds, transcribe } = recordingSettingsSchema.parse(settings.recording)
      const mime = uploadLimits.recordingMimeTypes[mode] as 'audio/webm' | 'video/webm'
      const file = received[0]?.file
      if (received.length !== 1 || answer.value !== 1 || !file?.size || file.size > uploadLimits.bytesPerFile || file.type !== mime) {
        throw reject('Send one valid recording within the file size limit.')
      }
      const bytes = new Uint8Array(await file.arrayBuffer())
      const seconds = webmRecordingSeconds(mime, bytes)
      if (seconds === null) throw reject('This file is not a playable recording of the selected type.')
      // The last encoded packet can be flushed just after MediaRecorder receives stop.
      if (seconds > maxSeconds + 0.25) throw reject(`Record a clip no longer than ${maxSeconds} ${maxSeconds === 1 ? 'second' : 'seconds'}.`)
      files.push({ stepId: step.stableId, name: mode === 'video' ? 'Video recording.webm' : 'Audio recording.webm', mime, bytes, transcribe })
      continue
    }
    const limits = uploadSettingsSchema.parse(settings.upload)
    if (!received.length || received.length !== answer.value || received.length > limits.maxFiles) throw reject('Select the files for this answer again.')
    for (const { file } of received) {
      if (!file.size || file.size > limits.maxBytes) throw reject('A file is empty or exceeds the maximum size for this question.')
      if (!limits.mimeTypes.includes(file.type)) throw reject(`Choose a ${limits.mimeTypes.map(type => uploadMimeLabels[type]).join(', ')} file.`)
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!matchesUploadSignature(file.type, bytes)) throw reject('A file’s contents do not match its declared type.')
      const name = file.name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim()
      const displayName = Array.from(name).slice(0, 180).join('') || 'attachment'
      files.push({ stepId: step.stableId, name: displayName, mime: file.type, bytes, transcribe: false })
    }
  }
  if (files.length !== uploads.length) throw new ValidationError('An attachment is outside the selected response path.')
  return files
}
