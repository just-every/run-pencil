import { validateRasterImage } from '../brand/logo'
import { NotFoundError, ValidationError } from '../../shared/errors'
import { questionImageKey, questionImageLimits, questionImageTypes, type QuestionImageAsset } from '../../shared/questionImages'

const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Disposition': 'attachment',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
}

export class QuestionImageAssets {
  constructor(private readonly bucket: R2Bucket) {}

  async upload(workspaceId: string, flowId: string, bytes: Uint8Array<ArrayBuffer>, contentType: string): Promise<QuestionImageAsset> {
    const mime = questionImageTypes.find(type => type === contentType)
    if (!mime) throw new ValidationError('Choose a PNG, JPEG or WebP image.')
    validateRasterImage(bytes, mime, questionImageLimits.bytes, 'image')
    const prefix = new TextEncoder().encode(mime + '\0')
    const fingerprint = new Uint8Array(prefix.length + bytes.length)
    fingerprint.set(prefix)
    fingerprint.set(bytes, prefix.length)
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', fingerprint)).toString('hex')
    const key = `question-images/${workspaceId}/${flowId}/${hash}`
    if (!questionImageKey.test(key)) throw new ValidationError('This form cannot store question images with its current identifier.')
    await this.bucket.put(key, bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: mime },
      customMetadata: { workspaceId, flowId, mime },
    })
    await this.requireOwned(workspaceId, { key, mime })
    return { key, mime }
  }

  async requireOwned(workspaceId: string, image: QuestionImageAsset) {
    const object = ownsQuestionImage(workspaceId, image.key) ? await this.bucket.head(image.key) : null
    if (!object || this.metadata(image.key, object) !== image.mime) {
      throw new ValidationError('Choose an available question image uploaded to this workspace.')
    }
  }

  async read(key: string, workspaceId?: string) {
    if (!questionImageKey.test(key) || workspaceId !== undefined && !ownsQuestionImage(workspaceId, key)) {
      throw new NotFoundError('This question image is unavailable.')
    }
    const object = await this.bucket.get(key)
    const mime = object && this.metadata(key, object)
    if (!object || !mime) throw new NotFoundError('This question image is unavailable.')
    return new Response(object.body, { headers: { ...headers, 'Content-Type': mime } })
  }

  private metadata(key: string, object: R2Object) {
    const [, workspaceId, flowId] = key.split('/')
    const mime = questionImageTypes.find(type => type === object.httpMetadata?.contentType)
    const metadata = object.customMetadata
    return mime && metadata?.workspaceId === workspaceId && metadata.flowId === flowId && metadata.mime === mime
      && object.size > 0 && object.size <= questionImageLimits.bytes ? mime : undefined
  }
}

export function ownsQuestionImage(workspaceId: string, key: string) {
  return key.startsWith(`question-images/${workspaceId}/`)
}
