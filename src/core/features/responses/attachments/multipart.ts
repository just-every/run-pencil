import { z } from 'zod'
import { uploadLimits } from '../../../shared/fileUploads'
import { ValidationError } from '../../../shared/errors'
import { resourceId } from '../../../shared/validation'
import type { AttachmentInput } from './validate'

export const multipartLimit = uploadLimits.bytesPerResponse + 6 * 1024 * 1024

export async function readUploadSubmission(request: Request) {
  if (!/^multipart\/form-data\s*;/i.test(request.headers.get('Content-Type') ?? '')) {
    throw new ValidationError('Send attachments as multipart form data.')
  }
  let form: FormData
  try { form = await request.formData() }
  catch { throw new ValidationError('The attachment request could not be read.') }
  const payload = z.tuple([z.string().max(5 * 1024 * 1024)]).safeParse(form.getAll('response'))
  if (!payload.success) throw new ValidationError('Invalid response metadata.')
  const uploads: AttachmentInput[] = []
  for (const [key, value] of form) {
    if (key === 'response') continue
    const stepId = resourceId.safeParse(key.slice(5))
    if (!key.startsWith('file:') || !stepId.success || typeof value === 'string' || uploads.length >= uploadLimits.filesPerResponse) {
      throw new ValidationError('Invalid attachment in the response.')
    }
    uploads.push({ stepId: stepId.data, file: value })
  }
  try { return { metadata: JSON.parse(payload.data[0]) as unknown, uploads } }
  catch { throw new ValidationError('Invalid response metadata.') }
}
