import { z } from 'zod'
import manifest from '../../../seed.json' with { type: 'json' }

export const uploadLimits = manifest.limits.upload
export const uploadMimeLabels: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
}
export const uploadSettingsSchema = z.object({
  maxFiles: z.number().int().min(1).max(uploadLimits.filesPerQuestion),
  maxBytes: z.number().int().min(1024).max(uploadLimits.bytesPerFile),
  mimeTypes: z.array(z.enum(uploadLimits.mimeTypes)).min(1).refine(types => new Set(types).size === types.length),
}).strict()
export const defaultUploadSettings = { maxFiles: 1, maxBytes: 2 * 1024 * 1024, mimeTypes: [...uploadLimits.mimeTypes] }

export function isAttachmentQuestion(type: string | null | undefined) {
  return type === 'file_upload' || type === 'recording'
}

export function selectedFiles(value: unknown): File[] {
  return Array.isArray(value) && typeof File !== 'undefined' && value.every(file => file instanceof File) ? value : []
}

export function attachmentCount(value: unknown) {
  return Array.isArray(value) ? selectedFiles(value).length : value
}
