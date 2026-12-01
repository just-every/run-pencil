import { verifySignedPayload } from '../restricted-access/credentials'
import type { ResponseContext } from '../../shared/hiddenFields'
import { PencilError } from '../../shared/errors'
import { surveyIdentity } from './survey-model'

type Scope = { workspaceId: string; flowId: string; revisionId: string }
export type SurveyGrant = {
  id: string
  origin: string
  context: ResponseContext
  contactId?: string
  expiresAt: number
}

export class SurveyGrantError extends PencilError {
  constructor() { super('SURVEY_GRANT_INVALID', 'This survey invitation is no longer available.') }
}

const prefix = 'survey1.'
const bytes = new TextEncoder()
export const isSurveyGrant = (value?: string): boolean => value?.startsWith(prefix) ?? false

export async function readSurveyIdentity(token: string | undefined, publicKey: string | null, scope: { workspaceId: string; origin: string; audience: string }, now: number) {
  if (!token || !publicKey) return undefined
  const parsed = surveyIdentity.safeParse(await verifySignedPayload(token, publicKey, 'pencil-survey-identity.v1.'))
  if (!parsed.success) return undefined
  const identity = parsed.data
  if (identity.workspaceId !== scope.workspaceId || identity.origin !== scope.origin || identity.audience !== scope.audience ||
      identity.expiresAt <= now || identity.expiresAt > now + 5 * 60_000) return undefined
  return identity
}

async function key(secret: string) {
  const material = await crypto.subtle.digest('SHA-256', bytes.encode('pencil-survey-grant.v1:' + secret))
  return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
const binding = (scope: Scope) => bytes.encode(JSON.stringify([scope.workspaceId, scope.flowId, scope.revisionId]))

export async function sealSurveyGrant(secret: string, scope: Scope, grant: SurveyGrant) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: binding(scope) }, await key(secret), bytes.encode(JSON.stringify(grant)))
  return prefix + Buffer.from(iv).toString('base64url') + '.' + Buffer.from(sealed).toString('base64url')
}

export async function readSurveyGrant(secret: string, scope: Scope, token: string): Promise<SurveyGrant> {
  try {
    if (token.length > 14000 || !/^survey1\.[\w-]{16}\.[\w-]+$/.test(token)) throw new Error()
    const [, nonce, ciphertext] = token.split('.')
    const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(nonce, 'base64url'), additionalData: binding(scope) },
      await key(secret), Buffer.from(ciphertext, 'base64url'))
    const grant = JSON.parse(new TextDecoder().decode(opened)) as SurveyGrant
    if (grant.expiresAt <= Date.now()) throw new Error()
    return grant
  } catch { throw new SurveyGrantError() }
}

export async function impressionHash(secret: string, parts: string[]) {
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, bytes.encode(JSON.stringify(['pencil-survey-impression.v1', ...parts])))
  return Buffer.from(signature).toString('base64url')
}
