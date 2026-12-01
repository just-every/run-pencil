import type { Hono } from 'hono'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { NotFoundError } from '../../shared/errors'
import { resourceId, validateInput } from '../../shared/validation'
import { releasedSubmission } from './read'

type DownloadScope = { workspaceId: string; flowId: string; responseId: string; attachmentId: string; sessionId: string }
const expiresInSeconds = 60
const encoder = new TextEncoder()

async function signatureKey(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
function signedContent({ workspaceId, flowId, responseId, attachmentId, sessionId }: DownloadScope, expires: number) {
  return encoder.encode(JSON.stringify(['pencil-attachment-download.v1', workspaceId, flowId, responseId, attachmentId, sessionId, expires]))
}
async function attachment(db: D1Database, scope: DownloadScope) {
  const item = await db.prepare(`SELECT a.object_key AS key,a.name,a.mime,a.size_bytes AS size FROM response_attachments a
    JOIN responses r ON r.id=a.response_id JOIN flows f ON f.id=r.flow_id AND f.workspace_id=r.workspace_id
    WHERE a.id=? AND r.id=? AND r.workspace_id=? AND r.flow_id=? AND ${releasedSubmission}`)
    .bind(scope.attachmentId, scope.responseId, scope.workspaceId, scope.flowId).first<{ key: string; name: string; mime: string; size: number }>()
  if (!item) throw new NotFoundError('This attachment is no longer available.')
  return item
}

function byteRange(value: string, size: number) {
  const match = /^bytes=(\d{0,16})-(\d{0,16})$/.exec(value)
  if (!match || (!match[1] && !match[2])) return null
  if (!match[1]) {
    const length = Math.min(Number(match[2]), size)
    return length ? { offset: size - length, length } : null
  }
  const offset = Number(match[1])
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (!Number.isSafeInteger(offset) || offset > end) return null
  return { offset, length: end - offset + 1 }
}

export function registerSubmissionAttachmentRoutes(app: Hono<WorkerEnvironment>) {
  const path = '/api/app/flows/:flowId/submissions/:responseId/attachments/:attachmentId'
  const params = validateInput('param', z.object({ flowId: resourceId, responseId: resourceId, attachmentId: z.uuid() }))
  const signed = validateInput('query', z.object({ expires: z.coerce.number().int().positive(), signature: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict())
  const setPrivateHeaders = (headers: Headers) => {
    headers.set('Cache-Control', 'private, no-store')
    headers.set('Referrer-Policy', 'no-referrer')
    headers.set('X-Content-Type-Options', 'nosniff')
  }

  app.get(path + '/link', params, async context => {
    const session = context.get('operatorSession')
    const platform = context.get('platform')
    const scope = { ...context.req.valid('param'), workspaceId: session.workspaceId, sessionId: session.id }
    await attachment(platform.databaseBinding, scope)
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds
    const signature = Buffer.from(await crypto.subtle.sign('HMAC', await signatureKey(platform.configuration.sessionSecret), signedContent(scope, expires))).toString('base64url')
    const location = context.req.path.replace(/\/link$/, '/download') + '?' + new URLSearchParams({ expires: String(expires), signature })
    const headers = new Headers({ Location: location })
    setPrivateHeaders(headers)
    return new Response(null, { status: 302, headers })
  })
  app.get(path + '/download', params, signed, async context => {
    const session = context.get('operatorSession')
    const platform = context.get('platform')
    const scope = { ...context.req.valid('param'), workspaceId: session.workspaceId, sessionId: session.id }
    const { expires, signature } = context.req.valid('query')
    const now = Math.floor(Date.now() / 1000)
    if (expires <= now || expires > now + expiresInSeconds ||
      !await crypto.subtle.verify('HMAC', await signatureKey(platform.configuration.sessionSecret), Buffer.from(signature, 'base64url'), signedContent(scope, expires))) {
      throw new NotFoundError('This download link is invalid or has expired.')
    }
    const item = await attachment(platform.databaseBinding, scope)
    const playable = item.mime === 'audio/webm' || item.mime === 'video/webm'
    const requested = playable ? context.req.header('Range') : undefined
    const range = requested ? byteRange(requested, item.size) : undefined
    if (range === null) {
      const headers = new Headers({ 'Content-Range': `bytes */${item.size}`, 'Accept-Ranges': 'bytes' })
      setPrivateHeaders(headers)
      return new Response(null, { status: 416, headers })
    }
    const object = await platform.formAssets.get(item.key, range ? { range } : undefined)
    if (!object || object.size !== item.size || object.httpMetadata?.contentType !== item.mime) throw new NotFoundError('This attachment is no longer available.')
    const fallback = item.name.replace(/[^ -~]|["\\]/g, '_')
    const filename = encodeURIComponent(item.name).replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16))
    const headers = new Headers({
      'Content-Type': item.mime,
      'Content-Length': String(range?.length ?? item.size),
      'Content-Disposition': `${playable ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${filename}`,
      'Content-Security-Policy': "sandbox; default-src 'none'",
    })
    setPrivateHeaders(headers)
    if (playable) headers.set('Accept-Ranges', 'bytes')
    if (range) headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${item.size}`)
    return new Response(object.body, { status: range ? 206 : 200, headers })
  })
}
