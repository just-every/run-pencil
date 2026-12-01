import type { PublicFlow } from '../../app/api'
import { NotFoundError } from '../../shared/errors'
import { ownsQuestionImage, publicQuestionImagePath, questionImageReference } from '../../shared/questionImages'

const lifetimeMilliseconds = 24 * 60 * 60 * 1000
const encoder = new TextEncoder()
const message = (key: string, expires: number) => encoder.encode(`pencil-question-image-v1\0${key}\0${expires}`)
const signingKey = (secret: string, usage: 'sign' | 'verify') =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage])

/** Grant image access only when an authorized respondent graph is delivered. */
export async function withQuestionImageUrls<T extends PublicFlow>(flow: T, workspaceId: string, secret: string): Promise<T> {
  const keys = new Set([...flow.steps.map(step => step.questionSettings?.image), ...flow.choices.map(choice => choice.image)]
    .filter(questionImageReference).map(image => image.key))
  if (!keys.size) return flow
  if ([...keys].some(key => !ownsQuestionImage(workspaceId, key))) throw new NotFoundError('A form image is unavailable.')
  const expires = Date.now() + lifetimeMilliseconds
  const hmac = await signingKey(secret, 'sign')
  const entries = await Promise.all([...keys].map(async key => {
    const signature = Buffer.from(await crypto.subtle.sign('HMAC', hmac, message(key, expires))).toString('base64url')
    return [key, `${publicQuestionImagePath}?${new URLSearchParams({ key, expires: String(expires), signature })}`] as const
  }))
  return { ...flow, questionImageUrls: Object.fromEntries(entries) }
}

export async function verifyQuestionImageUrl(key: string, expires: number, signature: string, secret: string) {
  if (expires <= Date.now()) return false
  return crypto.subtle.verify('HMAC', await signingKey(secret, 'verify'), Buffer.from(signature, 'base64url'), message(key, expires))
}
