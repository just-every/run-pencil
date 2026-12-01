import { NotFoundError, ValidationError } from '../../shared/errors'
import { themeAssetMime, type ThemeAsset, type ThemeAssetSlot } from '../../shared/formTheme'
import { decodeLogo, logoByteLimit, validateLogo } from './logo'

const assetKey = /^themes\/[A-Za-z0-9_-]{1,200}\/[a-f0-9-]{36}\/[a-f0-9]{64}$/

export type ThemeUpload = { mime: ThemeAsset['mime']; base64: string }

function validateFont(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 49 || view.getUint32(0) !== 0x774f4632 || view.getUint32(8) !== bytes.length ||
      view.getUint16(12) === 0 || view.getUint16(14) !== 0 || view.getUint32(16) > 8 * 1024 * 1024 ||
      view.getUint32(20) === 0 || view.getUint32(20) > bytes.length - 48) {
    throw new ValidationError('Choose a valid WOFF2 font.')
  }
}

export class ThemeAssets {
  constructor(private readonly bucket: R2Bucket) {}

  async store(workspaceId: string, themeId: string, slot: ThemeAssetSlot, upload: ThemeUpload): Promise<ThemeAsset> {
    if (upload.base64.length > 4 * Math.ceil(logoByteLimit / 3)) throw new ValidationError('The theme upload is too large.')
    const bytes = decodeLogo(upload.base64)
    if (bytes.length > logoByteLimit) throw new ValidationError('The theme upload is too large.')
    const mime = upload.mime
    if (slot === 'font' && mime === 'font/woff2') validateFont(bytes)
    else validateLogo(bytes, mime)
    const prefix = new TextEncoder().encode(mime + '\0')
    const fingerprint = new Uint8Array(prefix.length + bytes.length)
    fingerprint.set(prefix)
    fingerprint.set(bytes, prefix.length)
    const digest = await crypto.subtle.digest('SHA-256', fingerprint)
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const key = `themes/${workspaceId}/${themeId}/${hash}`
    if (!assetKey.test(key)) throw new ValidationError('This workspace cannot own the theme upload.')
    await this.bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: mime }, customMetadata: { workspaceId, flowId: themeId, mime } })
    return { key, mime }
  }

  async read(workspaceId: string, asset: ThemeAsset | undefined, published = false) {
    if (!asset || !assetKey.test(asset.key) || !asset.key.startsWith(`themes/${workspaceId}/`) ||
        !themeAssetMime.safeParse(asset.mime).success) throw new NotFoundError('This theme asset is not available.')
    const object = await this.bucket.get(asset.key)
    const [, , themeId] = asset.key.split('/')
    if (!object || object.size < 1 || object.size > logoByteLimit || object.httpMetadata?.contentType !== asset.mime ||
        object.customMetadata?.workspaceId !== workspaceId || object.customMetadata.flowId !== themeId || object.customMetadata.mime !== asset.mime) {
      throw new NotFoundError('This theme asset is not available.')
    }
    return new Response(object.body, { headers: {
      'Content-Type': asset.mime, 'Content-Disposition': 'attachment',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      ...(published ? { 'Access-Control-Allow-Origin': '*' } : {}),
    } })
  }
}
