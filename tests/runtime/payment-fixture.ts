import { env } from 'cloudflare:test'
import { createWorkerApp } from '../../src/core/app/worker'
import { createPencilPlatform } from '../../src/core/platform/runtime'
import type { StripeCharge, StripeChargeRefundedModel, StripeRefund, StripeRefundListMode, StripeRefundMode, StripeRefundStatus, StripeRequest, StripeSession } from './stripe-receiver.global'

// PAY-001 test edge only: the loopback Stripe stand-in from the global setup and events signed as Stripe signs them.
const origin = (env as unknown as { STRIPE_API_ORIGIN: string }).STRIPE_API_ORIGIN
// Marked example credentials: a short Stripe-shaped key and a signing secret named as examples.
export const stripeKey = 'rk_test_example1'
export const webhookSecret = 'whsec_example_worker_signing_secret'
export type { StripeChargeRefundedModel, StripeRefund, StripeRefundMode, StripeSession }

export const stripe = {
  async state() { return (await fetch(`${origin}/__control/state`)).json() as Promise<{ requests: StripeRequest[]; sessions: Record<string, StripeSession>; refunds: StripeRefund[] }> },
  /** The respondent pays on the hosted page, or the session times out unpaid. */
  async settle(action: 'complete' | 'expire', id: string) { return (await fetch(`${origin}/__control/${action}/${id}`, { method: 'POST' })).json() as Promise<StripeSession> },
  async charge(id: string) {
    const response = await fetch(`${origin}/v1/charges/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${stripeKey}` } })
    if (!response.ok) throw new Error(`Could not read Stripe charge ${id}.`)
    return response.json() as Promise<StripeCharge>
  },
  async setChargeRefundedModel(paymentIntent: string, model: StripeChargeRefundedModel) {
    const response = await fetch(`${origin}/__control/charge-refunded-model`, { method: 'POST', body: JSON.stringify({ paymentIntent, model }) })
    if (!response.ok) throw new Error(`Could not configure Stripe charge refunded model ${model}.`)
  },
  async setRefundMode(paymentIntent: string, mode: StripeRefundMode) {
    const response = await fetch(`${origin}/__control/refund-mode`, { method: 'POST', body: JSON.stringify({ paymentIntent, mode }) })
    if (!response.ok) throw new Error(`Could not configure Stripe refund mode ${mode}.`)
  },
  async setRefundList(paymentIntent: string, list: StripeRefundListMode) {
    const response = await fetch(`${origin}/__control/refund-list`, { method: 'POST', body: JSON.stringify({ paymentIntent, ...list }) })
    if (!response.ok) throw new Error(`Could not configure Stripe refund list ${list.mode}.`)
  },
  /** Stripe may forget an idempotency key once it is 24 hours old. */
  async expireRefundKeys(paymentIntent: string) {
    const response = await fetch(`${origin}/__control/expire-refund-keys`, { method: 'POST', body: JSON.stringify({ paymentIntent }) })
    if (!response.ok) throw new Error('Could not expire Stripe idempotency keys.')
  },
  /** A refund Pencil's current code did not request: from the Stripe Dashboard, from Pencil 0.7.3, or made later by Stripe itself. */
  async refundOutsidePencil(paymentIntent: string, amount: number, idempotencyKey?: string, metadata: Record<string, string> = {}) {
    const form = new URLSearchParams({ payment_intent: paymentIntent, amount: String(amount) })
    for (const [name, value] of Object.entries(metadata)) form.set(`metadata[${name}]`, value)
    const response = await fetch(`${origin}/v1/refunds`, { method: 'POST', body: form.toString(),
      headers: { Authorization: `Bearer ${stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) } })
    if (!response.ok) throw new Error(`Stripe refused the ${amount} refund outside Pencil.`)
    return response.json() as Promise<StripeRefund>
  },
  /** The refund was made this long ago. */
  async backdateRefund(id: string, seconds: number) {
    const response = await fetch(`${origin}/__control/refund-age`, { method: 'POST', body: JSON.stringify({ id, seconds }) })
    if (!response.ok) throw new Error(`Could not backdate Stripe refund ${id}.`)
  },
  async settleRefund(id: string, status: Exclude<StripeRefundStatus, 'pending'>) {
    const response = await fetch(`${origin}/__control/refund-status`, { method: 'POST', body: JSON.stringify({ id, status }) })
    if (!response.ok) throw new Error(`Could not set Stripe refund ${id} to ${status}.`)
    return response.json() as Promise<StripeRefund>
  },
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
export async function stripeEvent(type: string, object: unknown, options: { secret?: string; at?: number; id?: string; request?: { id: string | null; idempotency_key: string | null } } = {}) {
  const at = options.at ?? Math.floor(Date.now() / 1000), id = options.id ?? `evt_test_${crypto.randomUUID().replaceAll('-', '')}`
  const body = JSON.stringify({ id, object: 'event', api_version: '2024-06-20', type, created: at, livemode: false, ...(options.request ? { request: options.request } : {}), data: { object } })
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(options.secret ?? webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return { id, body, header: `t=${at},v1=${hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${at}.${body}`)))}` }
}

/** Delivers an event to Pencil's public webhook route as Stripe would: raw JSON plus its Stripe-Signature header. */
export async function deliver(event: { body: string; header: string }) {
  const app = createWorkerApp(undefined, createPencilPlatform('http://localhost', env))
  const response = await app.request('http://localhost/api/public/payments/stripe', { method: 'POST', body: event.body,
    headers: { Host: 'localhost', 'Content-Type': 'application/json', 'Stripe-Signature': event.header, 'CF-Connecting-IP': `stripe-${crypto.randomUUID()}` } })
  return { status: response.status, ...await response.json() as { received: boolean; outcome: string } }
}
