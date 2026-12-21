import type { CheckoutOptions, PaymentLine } from '../../shared/payments'

/** The Stripe API version Pencil reads and writes; event payloads keep the fields it uses across versions. */
export const stripeApiVersion = '2024-06-20'
export const stripeSignatureToleranceSeconds = 300

/** Keeps only Stripe's status and error code: its message text can quote part of the key or the account id. */
export class StripeRequestError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, readonly errorType?: string) { super(`Stripe answered ${status}${code ? ` (${code})` : ''}.`) }
}

export type StripeRefund = {
  id: string; charge: string; payment_intent: string; amount: number; currency: string; status: string; created: number
  metadata?: { pencil_refund_attempt?: string }
}

// Refund objects carry no mode of their own; charges must state theirs.
type PeriodObject = { id: string; created: number; livemode?: boolean; amount: number; currency: string; status: string; payment_intent: string | null }
export type PeriodCharge = PeriodObject & { paid: boolean; captured: boolean; amount_captured: number }
export type PeriodRefund = PeriodObject
/** At most 1,000 objects per list in one comparison. */
const periodPages = 10

export type CheckoutSession = { metadata?: Record<string, string>; client_reference_id?: string | null; id: string; url: string | null; amount_total: number | null; expires_at: number; livemode: boolean; status: string | null; payment_status: string; payment_intent: string | null }

/** Only the hosted Checkout page takes card or bank details; this client never sees them. */
export function stripeClient(origin: string, secretKey: string) {
  const call = async <T>(method: 'GET' | 'POST', path: string, form?: URLSearchParams, idempotencyKey?: string): Promise<T> => {
    const response = await fetch(`${origin}${path}`, {
      method, redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': stripeApiVersion, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      ...(form ? { body: form.toString() } : {}),
    })
    const body = await response.json().catch(() => ({})) as { error?: { code?: string; type?: string } }
    if (!response.ok) throw new StripeRequestError(response.status, body?.error?.code, body?.error?.type)
    return body as T
  }
  return {
    async createCheckoutSession(input: { lines: PaymentLine[]; checkout?: CheckoutOptions; successUrl: string; cancelUrl: string; responseId: string; attempt: number; idempotencyKey: string }) {
      const recurring=input.checkout?.mode==='subscription' || (input.checkout?.mode==='donation' && !!input.checkout.interval)
      const form = new URLSearchParams({ mode: recurring ? 'subscription' : 'payment', success_url: input.successUrl, cancel_url: input.cancelUrl, client_reference_id: input.responseId,
        'metadata[pencil_response]': input.responseId, 'metadata[pencil_attempt]': String(input.attempt),
        'payment_intent_data[metadata][pencil_response]': input.responseId, 'payment_intent_data[metadata][pencil_attempt]': String(input.attempt) })
      form.set('payment_method_types[0]','card')
      if(input.checkout?.ach)form.set('payment_method_types[1]','us_bank_account')
      form.set('automatic_tax[enabled]', String(input.checkout?.automaticTax ?? false))
      if (input.checkout?.automaticTax) form.set('billing_address_collection', 'required')
      if (input.checkout?.couponId) form.set('discounts[0][coupon]', input.checkout.couponId)
      else form.set('allow_promotion_codes', String(input.checkout?.promotionCodes ?? false))
      if (input.checkout?.receipts && !recurring) form.set('customer_creation', 'always')
      if(recurring) {
        form.delete('payment_intent_data[metadata][pencil_response]');form.delete('payment_intent_data[metadata][pencil_attempt]')
        form.set('subscription_data[metadata][pencil_response]',input.responseId);form.set('subscription_data[metadata][pencil_attempt]',String(input.attempt))
      }
      let customPrice:string|undefined
      if(input.checkout?.customDonation) {
        const price=await call<{id:string}>('POST','/v1/prices',new URLSearchParams({currency:'usd','product_data[name]':input.lines[0].name,'custom_unit_amount[enabled]':'true','custom_unit_amount[minimum]':String(input.checkout.minimum),'custom_unit_amount[maximum]':String(input.checkout.maximum),'custom_unit_amount[preset]':String(input.lines[0].unitAmount)}),input.idempotencyKey+':price')
        if(typeof price.id!=='string' || !price.id)throw new StripeRequestError(502,'invalid-price-response')
        customPrice=price.id
      }
      input.lines.forEach((line, index) => {
        const price=input.checkout?.mode==='subscription'?input.checkout.priceId:customPrice
        if(price) {form.set(`line_items[${index}][price]`,price);form.set(`line_items[${index}][quantity]`,String(line.quantity));return}
        if(recurring)form.set(`line_items[${index}][price_data][recurring][interval]`,input.checkout!.interval!)
        form.set(`line_items[${index}][price_data][currency]`, 'usd')
        form.set(`line_items[${index}][price_data][unit_amount]`, String(line.unitAmount))
        form.set(`line_items[${index}][price_data][product_data][name]`, line.name)
        form.set(`line_items[${index}][quantity]`, String(line.quantity))
      })
      return call<CheckoutSession>('POST', '/v1/checkout/sessions', form, input.idempotencyKey)
    },
    retrieveInvoice: (id:string) => call<{payment_intent:string|null;subscription:string|null;amount_paid:number;currency:string}>('GET',`/v1/invoices/${encodeURIComponent(id)}`),
    retrievePrice: (id:string) => call<{active:boolean;currency:string;unit_amount:number|null;recurring:{interval:string;interval_count:number}|null}>('GET',`/v1/prices/${encodeURIComponent(id)}`),
    refund: (intent: string, amount: number, key: string) => call<StripeRefund>('POST', '/v1/refunds',
      new URLSearchParams({payment_intent: intent, amount: String(amount), 'metadata[pencil_refund_attempt]': key}), key),
    async chargeRefunded(chargeId: string, intent: string) {
      const charge = await call<{id: string; payment_intent: string; amount_refunded: number}>('GET', `/v1/charges/${encodeURIComponent(chargeId)}`)
      if (charge.id !== chargeId || charge.payment_intent !== intent || !Number.isSafeInteger(charge.amount_refunded) || charge.amount_refunded < 0) {
        throw new StripeRequestError(502, 'invalid-refunded-charge')
      }
      return charge.amount_refunded
    },
    async refundsForIntent(intent: string) {
      const rows: StripeRefund[] = []
      const seen = new Set<string>()
      const params = new URLSearchParams({payment_intent: intent, limit: '100'})
      for (;;) {
        const page = await call<{data: StripeRefund[]; has_more: boolean}>('GET', '/v1/refunds?' + params)
        if (!Array.isArray(page.data) || typeof page.has_more !== 'boolean' ||
            page.data.some(row => !row.id || row.payment_intent !== intent || !Number.isSafeInteger(row.amount) || row.amount <= 0)) {
          throw new StripeRequestError(502, 'invalid-refund-list')
        }
        for (const refund of page.data) {
          if (seen.has(refund.id)) throw new StripeRequestError(502, 'invalid-pagination')
          seen.add(refund.id)
          rows.push(refund)
        }
        if (!page.has_more) return rows
        const after = page.data.at(-1)?.id
        if (!after) throw new StripeRequestError(502, 'invalid-pagination')
        params.set('starting_after', after)
      }
    },
    /** Every charge created in [chargesFrom, end) and refund created in [refundsFrom, end), newest first.
     * Any page that is malformed, repeats an object, leaves its window or mode, or exceeds the budget fails the read. */
    async periodObjects(chargesFrom: number, end: number, refundsFrom: number, livemode: boolean) {
      const list = async <T extends PeriodObject>(path: string, from: number, valid: (row: T) => boolean) => {
        const rows: T[] = [], seen = new Set<string>()
        let after = ''
        for (let page = 0; page < periodPages; page++) {
          const result = await call<{ data?: unknown; has_more?: unknown }>('GET', `${path}?limit=100&created[gte]=${from}&created[lt]=${end}${after ? '&starting_after=' + encodeURIComponent(after) : ''}`)
          if (!Array.isArray(result.data) || typeof result.has_more !== 'boolean') throw new StripeRequestError(502, 'invalid-period-page')
          for (const row of result.data as T[]) {
            if (!row || typeof row.id !== 'string' || !row.id || seen.has(row.id) || !Number.isSafeInteger(row.created) || row.created < from || row.created >= end
              || (rows.length && row.created > rows.at(-1)!.created) || (row.livemode !== undefined && row.livemode !== livemode) || !Number.isSafeInteger(row.amount) || row.amount <= 0
              || typeof row.currency !== 'string' || typeof row.status !== 'string' || !(row.payment_intent === null || typeof row.payment_intent === 'string') || !valid(row)) {
              throw new StripeRequestError(502, 'invalid-period-row')
            }
            seen.add(row.id); rows.push(row)
          }
          if (!result.has_more) return rows
          if (!result.data.length) throw new StripeRequestError(502, 'invalid-pagination')
          after = rows.at(-1)!.id
        }
        throw new StripeRequestError(502, 'period-too-large')
      }
      return {
        charges: await list<PeriodCharge>('/v1/charges', chargesFrom, row => row.livemode === livemode && typeof row.paid === 'boolean' && typeof row.captured === 'boolean' && Number.isSafeInteger(row.amount_captured) && row.amount_captured >= 0),
        refunds: await list<PeriodRefund>('/v1/refunds', refundsFrom, () => true),
      }
    },
    expireCheckoutSession: (id: string) => call<CheckoutSession>('POST', `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, new URLSearchParams()),
    retrieveCheckoutSession: (id: string) => call<CheckoutSession>('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`),
    checkListAccess: (resource: 'checkout/sessions' | 'charges' | 'refunds') => call<void>('GET', `/v1/${resource}?limit=1`),
  }
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')

/** Stripe-Signature `t=<seconds>,v1=<hex>`: HMAC-SHA256 of `<t>.<raw body>` keyed by the endpoint's signing secret.
 * A forged signature or a timestamp outside the tolerance is refused before the body is read. */
export async function stripeSignatureValid(payload: string, header: string | undefined, secret: string, nowSeconds: number) {
  const parts = (header ?? '').split(',').map(part => part.trim().split('=') as [string, string | undefined])
  const timestamp = Number(parts.find(([name]) => name === 't')?.[1])
  const signatures = parts.filter(([name, value]) => name === 'v1' && /^[a-f0-9]{64}$/.test(value ?? '')).map(([, value]) => value!)
  if (!Number.isInteger(timestamp) || !signatures.length || Math.abs(nowSeconds - timestamp) > stripeSignatureToleranceSeconds) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${payload}`)))
  // Compare every candidate in full so timing does not reveal a matching prefix.
  return signatures.map(signature => [...signature].reduce((difference, character, index) => difference | (character.charCodeAt(0) ^ expected.charCodeAt(index)), 0)).some(difference => difference === 0)
}
