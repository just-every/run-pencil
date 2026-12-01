import { decodeLogo, validateLogo } from '../brand'
import { NotFoundError, ValidationError } from '../../shared/errors'
import type { FormSettings } from '../../shared/hiddenFields'
import { linkPreviewIssue, linkPreviewLimits, previewImageKey, type LinkPreviewReference } from '../../shared/linkPreview'

const allowedMime = new Set(['image/png', 'image/jpeg', 'image/webp'])
const assetHeaders = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; sandbox" }

/** Revision image bytes live in R2 alongside the database references. */
export class LinkPreviewAssets {
  constructor(private readonly bucket: R2Bucket) {}

  private metadata(object: R2Object, key: string, workspaceId?: string, flowId?: string, claimedMime?: string) {
    const [, workspace, flow] = key.split('/'), metadata = object.customMetadata
    if (!previewImageKey(key) || metadata?.workspaceId !== workspace || metadata?.flowId !== flow ||
      workspaceId !== undefined && workspaceId !== workspace || flowId !== undefined && flowId !== flow ||
      !allowedMime.has(metadata?.mime ?? '') || object.httpMetadata?.contentType !== metadata?.mime ||
      claimedMime !== undefined && claimedMime !== metadata?.mime || object.size < 1 || object.size > linkPreviewLimits.imageBytes) {
      throw new ValidationError('This share image does not belong to the requested form or has invalid image metadata.')
    }
    return metadata!.mime
  }

  private async owned(workspaceId: string, flowId: string, key: string, mime?: string) {
    if (!previewImageKey(key) || !key.startsWith(`previews/${workspaceId}/${flowId}/`)) throw new ValidationError('Choose a share image uploaded to this form.')
    const object = await this.bucket.head(key)
    if (!object) throw new ValidationError('This share image is no longer available. Upload it again.')
    this.metadata(object, key, workspaceId, flowId, mime)
    return object
  }

  async save(workspaceId: string, flowId: string, settings: FormSettings): Promise<FormSettings> {
    const image = settings.linkPreview?.image
    if (!image) return settings
    const issue = linkPreviewIssue(settings.linkPreview)
    if (issue) throw new ValidationError(issue)
    if ('key' in image) {
      await this.owned(workspaceId, flowId, image.key, image.mime)
      return settings
    }
    const bytes = decodeLogo(image.base64)
    return this.withPreviewImage(settings, await this.storeImage(workspaceId, flowId, bytes, image.mime), image.mime, image.alt)
  }

  async storeImage(workspaceId: string, flowId: string, bytes: Uint8Array, mime: string) {
    validateLogo(bytes, mime)
    const prefix = new TextEncoder().encode(mime + '\0'), fingerprint = new Uint8Array(prefix.length + bytes.length)
    fingerprint.set(prefix); fingerprint.set(bytes, prefix.length)
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', fingerprint))].map(byte => byte.toString(16).padStart(2, '0')).join('')
    const key = `previews/${workspaceId}/${flowId}/${hash}`
    if (!previewImageKey(key)) throw new ValidationError('This form cannot own a share image with its current identifier.')
    await this.bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: mime }, customMetadata: { workspaceId, flowId, mime } })
    await this.owned(workspaceId, flowId, key, mime)
    return key
  }

  async checkOwnedImage(workspaceId: string, flowId: string, key: string, mime: string) {
    await this.owned(workspaceId, flowId, key, mime)
  }

  private withPreviewImage(settings: FormSettings, key: string, mime: string, alt: string) {
    const reference: LinkPreviewReference = { mime, key, alt }
    return { ...settings, linkPreview: { ...settings.linkPreview, image: reference } }
  }

  async copyOwned(workspaceId: string, sourceFlowId: string, destinationFlowId: string, settings: FormSettings): Promise<FormSettings> {
    const image = settings.linkPreview?.image
    if (!image || 'base64' in image) return this.save(workspaceId, destinationFlowId, settings)
    const key = await this.copyImage(workspaceId, sourceFlowId, destinationFlowId, image.key, image.mime)
    return this.withPreviewImage(settings, key, image.mime, image.alt)
  }

  async copyImage(workspaceId: string, sourceFlowId: string, destinationFlowId: string, key: string, mime: string) {
    await this.owned(workspaceId, sourceFlowId, key, mime)
    const object = await this.bucket.get(key)
    if (!object) throw new ValidationError('This share image is no longer available. Upload it again.')
    this.metadata(object, key, workspaceId, sourceFlowId, mime)
    return this.storeImage(workspaceId, destinationFlowId, new Uint8Array(await object.arrayBuffer()), mime)
  }

  async readOwned(workspaceId: string, flowId: string, key: string): Promise<Response> {
    await this.owned(workspaceId, flowId, key)
    return this.read(key)
  }

  /** Caller must first resolve the key through an accessible published revision. */
  async read(key: string, disposition?: 'attachment'): Promise<Response> {
    if (!previewImageKey(key)) throw new NotFoundError('This share image is not available.')
    const object = await this.bucket.get(key)
    if (!object) throw new NotFoundError('This share image is not available.')
    const mime = this.metadata(object, key)
    return new Response(object.body, { headers: { ...assetHeaders, 'Content-Type': mime, ...(disposition ? { 'Content-Disposition': disposition } : {}) } })
  }
}
