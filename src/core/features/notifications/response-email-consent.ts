import { subscriptionCurrent } from './response-email-data'

export const responseEmailConsentPath = '/api/public/response-email'
export type ConsentAction = 'confirm' | 'unsubscribe'
export type ConsentSubscription = { subscriptionId: string; nonce: string }

async function signatureKey(secret: string) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
function signedValue(subscription: ConsentSubscription, action: ConsentAction) {
  return new TextEncoder().encode(JSON.stringify(['pencil-response-email.v1', action, subscription.subscriptionId, subscription.nonce]))
}

export async function responseEmailConsentUrl(origin: string, secret: string, subscription: ConsentSubscription, action: ConsentAction) {
  const signature = await crypto.subtle.sign('HMAC', await signatureKey(secret), signedValue(subscription, action))
  const hex = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
  return new URL(`${responseEmailConsentPath}/${action}/${subscription.subscriptionId}.${hex}`, origin).href
}

export async function changeResponseEmailConsent(db: D1Database, secret: string, action: ConsentAction, token: string, now = new Date().toISOString()) {
  const match = /^([a-f\d-]{36})\.([a-f\d]{64})$/.exec(token)
  if (!match) return false
  const [, subscriptionId, hex] = match
  const subscription = await db.prepare('SELECT id AS subscriptionId,nonce FROM response_email_subscriptions WHERE id=? AND nonce IS NOT NULL')
    .bind(subscriptionId).first<ConsentSubscription>()
  if (!subscription) return false
  const signature = Uint8Array.from(hex.match(/../g)!, byte => parseInt(byte, 16))
  if (!await crypto.subtle.verify('HMAC', await signatureKey(secret), signature, signedValue(subscription, action))) return false
  const statement = action === 'confirm'
    ? db.prepare(`UPDATE response_email_subscriptions AS s SET confirmed_at=COALESCE(confirmed_at,?)
        WHERE id=? AND nonce=? AND unsubscribed_at IS NULL AND ${subscriptionCurrent} RETURNING id`)
    : db.prepare('UPDATE response_email_subscriptions SET unsubscribed_at=COALESCE(unsubscribed_at,?) WHERE id=? AND nonce=? RETURNING id')
  return !!await statement.bind(now, subscriptionId, subscription.nonce).first()
}
