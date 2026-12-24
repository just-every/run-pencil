import type { Delegation } from './comparison-store'
import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import type { ChoiceOption, FlowStep } from '../../app/api'
import { NotFoundError, ValidationError } from '../../shared/errors'
import { paymentQuote, paymentSettings, type PaymentQuote, type PaymentState } from '../../shared/payments'
import type { IntegrationConnections, PaymentConnection } from '../../platform/config/connections'
import type { OrderSelection } from './orders'
import type { EventMatch, PaymentAttempt, PaymentRepository, PaymentRow, ReadBy } from './repository'
import { refundWebhook, requestRefund } from './refunds'
import { settlePlace, type SettlePlace } from './settle-place'
import { answerOf } from './unconfirmed'
import { canEnd, checkoutUrl, ended, matchesSession, settled, uncertainCheckout, validSessionId } from './checkout'
import { StripeRequestError, stripeApiVersion, stripeClient, stripeSignatureValid, type CheckoutSession } from './stripe'

export type StripeEvent = { request?: { idempotency_key?: string | null } | null; id: string; type: string; created: number; livemode: boolean; data: { object: Record<string, unknown> } }
export type PaymentReceipt = { state: PaymentState; checkoutUrl?: string; checkoutSessionId?: string }
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
const sha256 = async (value: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
const unavailable = 'This form takes payment through Stripe, and the business has not finished connecting it. Your answers have not been sent; try again later.'

function stripeEvent(value: unknown): StripeEvent | undefined {
  const event = value as StripeEvent
  return event && typeof event === 'object' && typeof event.id === 'string' && /^evt_/.test(event.id) && typeof event.type === 'string' && Number.isInteger(event.created)
    && typeof event.livemode === 'boolean' && !!event.data?.object && typeof event.data.object === 'object' ? event : undefined
}

/** PAY-001: the respondent pays on Stripe Checkout; the amount is Pencil's, and only a signed Stripe event marks it paid. */
export class PaymentService {
  constructor(private readonly repository: PaymentRepository, private readonly connections: IntegrationConnections, private readonly options: { appOrigin: string; apiOrigin: string; secret: string }) {}

  forResponse(responseId: string) { return this.repository.forResponse(responseId) }

  support(workspaceId: string, operatorId: string, code: string, delegation?: D1Sql) {
    return this.repository.support(workspaceId, operatorId, code, delegation)
  }

  /** Orders behind one buyer's exact address, one support code or one order, under current owner authority. */
  orders(workspaceId: string, operatorId: string, selection: OrderSelection, delegation?: D1Sql) {
    return this.repository.orders(workspaceId, operatorId, selection, delegation)
  }
  responseEmails(workspaceId: string, responseId: string) { return this.repository.responseEmails(workspaceId, responseId) }

  async ledger(workspaceId: string, state?: string) {
    const rows=await this.repository.ledger(workspaceId,state)
    if(rows.length>1000)throw new ValidationError('This payment view exceeds 1,000 rows. Export responses or narrow the status.')
    const withoutPlace=new Set(await this.repository.withoutPlace(workspaceId))
    return rows.map(row => ({
      withoutPlace: withoutPlace.has(row.responseId), flowTitle: row.flowTitle,
      responseId: row.responseId, flowId: row.flowId, submittedAt: row.submittedAt, provider: 'stripe', id: row.paymentIntentId ?? row.checkoutSessionId,
      state: row.state, amount: row.amount, total: row.total, refundedAmount: row.refundedAmount,
      methodType: row.methodType, methodLast4: row.methodLast4, subscriptionStatus: row.subscriptionStatus,
      at: row.stateChangedAt, attempt: row.attempt, conflict: row.conflict,
      endUnconfirmed: !settled(row) && !ended(row) && (!!row.endingAt || row.state === 'cancelled' || row.state === 'expired'),
    }))
  }

  /** The orders whose place somebody has to decide about: Stripe does not say how they ended, or they were paid without one. */
  openPlaces(workspaceId: string, order?: string, agent?: { operatorId: string; delegation: D1Sql }) { return this.repository.openPlaces(workspaceId, order, agent) }
  placeless(responseId: string) { return this.repository.placeless(responseId) }
  settlePlace(input: SettlePlace) {
    return settlePlace({ repository: this.repository, apiOrigin: this.options.apiOrigin, connection: () => this.connections.payment().catch(() => undefined),
      end: (payment, guard) => this.endCheckout(payment, guard), apply: (event, connection, read) => this.apply(event, connection, read) }, input)
  }
  /** Tells every owner about places that Stripe leaves open. The minute timer calls it after asking Stripe. */
  alertUnconfirmed(now: string) { return this.repository.alertUnconfirmed(now) }

  async refund(workspaceId:string,responseId:string,amount:number) {
    const load=async()=>{
      const payment=await this.repository.inWorkspace(workspaceId,responseId)
      if(!payment)throw new NotFoundError('This payment is not available.')
      return payment
    }
    const payment=await load()
    if(!payment.paymentIntentId || !Number.isSafeInteger(amount) || amount<1 || amount>(payment.total??payment.providerAmount??payment.amount))throw new ValidationError('Refund no more than the remaining captured amount.')
    const stripe = stripeClient(this.options.apiOrigin, (await this.connection()).secretKey)
    return requestRefund(this.repository.refunds, payment, amount, stripe, load)
  }

  /** The owner's provider comparison for a UTC day or month, kept apart from the recorded period read. */
  async reconcile(workspaceId:string,period:string) {
    const connection=await this.connection()
    return this.repository.compare(workspaceId, period, connection.secretKey.includes('_live_'),
      async () => stripeClient(this.options.apiOrigin, connection.secretKey))
  }

  /** Explicit, read-only comparison. Project an allowlist, never the
   * account report. Order labels cannot be joined across selections. */
  async linkedPeriod(workspaceId: string, principal: string, delegation: Delegation) {
    const { selection } = delegation
    const { flowId, revisionId, period, mode } = selection
    const report = await this.repository.compare(workspaceId, period, mode === 'live', async () => {
      const connection = await this.connections.payment().catch(() => undefined)
      if (!connection || connection.secretKey.includes('_live_') !== (mode === 'live')) {
        throw new ValidationError('Comparison requires an existing Stripe connection in the selected mode.')
      }
      return stripeClient(this.options.apiOrigin, connection.secretKey)
    }, delegation)
    if (report.status === 'acknowledged') return report
    const encode = new TextEncoder()
    const key = await crypto.subtle.importKey('raw', encode.encode('pencil-comparison:' + this.options.secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const differences = await Promise.all(report.differences.map(async ({ paymentIntentId, kind, recordedCents, providerCents }) => {
      const subject = JSON.stringify([workspaceId, principal, flowId, revisionId ?? null, period, mode, paymentIntentId])
      const order = hex(await crypto.subtle.sign('HMAC', key, encode.encode(subject))).slice(0, 32)
      return { order, kind, recordedCents, providerCents }
    }))
    return { status: 'complete', selection, window: { ...report.window, timezone: 'UTC' }, observedAt: new Date().toISOString(),
      currency: 'usd', simulated: mode === 'test', recordedNetCents: report.pencil, next: null,
      providerComparison: { provider: 'stripe', coverage: 'linked_subset', status: report.status, differences,
        capturedCents: report.providerPaid, refundedCents: report.providerRefunded, netCents: report.providerNet } }
  }

  /** Recorded money for one publication, mode and UTC window. No provider call. */
  period(input: Parameters<PaymentRepository['period']>[1]) {
    return this.repository.period(this.options.secret, input)
  }

  async connection(): Promise<PaymentConnection> {
    const saved = await this.connections.payment().catch(() => undefined)
    if (!saved) throw new ValidationError(unavailable)
    return saved
  }

  /** The total recomputed from the published revision: accepted on-path answers and server-evaluated calculations only. */
  quote(step: FlowStep, flow: { steps: FlowStep[]; choices: ChoiceOption[] }, answers: Record<string, unknown>, calculations: Record<string, unknown>): PaymentQuote {
    const settings = paymentSettings(step)
    if (!settings) throw new ValidationError('This payment step has no valid pricing.')
    const quote = paymentQuote(settings, flow, answers, calculations, step.prompt)
    if ('issue' in quote) throw new ValidationError(quote.issue, [{ stepId: step.id, reason: quote.issue }])
    return quote
  }

  /** A respondent's return link for one attempt. It is derived, so a retry rebuilds the same Checkout URLs. */
  async returnToken(responseId: string, attempt: number) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`pencil-payment-return:${this.options.secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const token = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${responseId}:${attempt}`)))
    return { token, hash: await sha256(token) }
  }

  returnTokenHash(token: string) { return sha256(token) }
  byReturnToken(hash: string) { return this.repository.byReturnToken(hash) }

  async attempt(input: { responseId: string; attempt: number; stepId: string; completionStepId: string; quote: PaymentQuote; connection: PaymentConnection }): Promise<PaymentAttempt> {
    if(input.attempt>1) {
      // The response-owned replacement write predates Checkout preferences and billing metadata.
      // Keep new modes fail-closed until that transaction can carry and reset their complete state.
      const previous=await this.repository.forResponse(input.responseId)
      const extended=(checkout:{mode?:string;ach?:boolean}|undefined)=>checkout?.mode==='subscription'||checkout?.mode==='donation'||checkout?.ach===true
      if(extended(input.quote.checkout) || (previous && extended(JSON.parse(previous.checkoutSettingsJson))))throw new ValidationError('This payment mode cannot replace a cancelled or expired checkout. Ask the business to check it before starting a new response.')
    }
    if(input.quote.checkout?.mode==='subscription') {
      let price:Awaited<ReturnType<ReturnType<typeof stripeClient>['retrievePrice']>>
      try {price=await stripeClient(this.options.apiOrigin,input.connection.secretKey).retrievePrice(input.quote.checkout.priceId!)}catch{throw new ValidationError('Stripe could not verify the subscription price. Check the price and connection.')}
      if(!price.active || price.currency!=='usd' || price.unit_amount!==input.quote.total || price.recurring?.interval!==input.quote.checkout.interval || price.recurring?.interval_count!==1)throw new ValidationError('The active Stripe USD price must match this step’s fixed amount and monthly or yearly interval.')
    }
    return { stepId: input.stepId, completionStepId: input.completionStepId, livemode: input.connection.secretKey.includes('_live_'), attempt: input.attempt, amount: input.quote.total, lines: input.quote.lines, checkout: input.quote.checkout, returnTokenHash: (await this.returnToken(input.responseId, input.attempt)).hash }
  }

  // Never derive a fresh operation from resubmitted answers. A bounded replay
  // must have the same installation, provider account, URLs, terms and key.
  private async create(payment: PaymentRow, slug: string) {
    const connection = await this.connections.payment().catch(() => undefined)
    const { token, hash } = await this.returnToken(payment.responseId, payment.attempt)
    if (!connection || payment.returnTokenHash !== hash || connection.secretKey.includes('_live_') !== Boolean(payment.livemode)) return
    const back = (outcome: 'success' | 'cancel') => `${this.options.appOrigin}/f/${encodeURIComponent(slug)}?payment-return=${outcome}&payment-key=${token}`
    const open = { lines: JSON.parse(payment.linesJson), checkout: JSON.parse(payment.checkoutSettingsJson),
      successUrl: back('success'), cancelUrl: back('cancel'), responseId: payment.responseId, attempt: payment.attempt,
      idempotencyKey: `pencil-checkout:${payment.responseId}:${payment.attempt}` }
    const hashed = (input: object) => sha256(JSON.stringify([stripeApiVersion, this.options.apiOrigin, connection.secretKey, input]))
    // Where places are limited, Stripe closes the page when the hold ends. A limit set or lifted since a lost reply
    // changes nothing for that page: Stripe answers its key only to the request it first got.
    const page = await this.repository.pageEnd(payment), ending = page && { ...open, expiresAt: page.expiresAt }
    const earlier = payment.operationHash
    const input = ending && (earlier ? earlier === await hashed(ending) : page.limited) ? ending : open
    if (input === ending && ending.expiresAt * 1000 <= Date.now()) return
    const operation = await hashed(input)
    const repo = this.repository.checkout
    const until = await repo.claim(payment, operation)
    if (!until) return
    try {
      const session = await stripeClient(this.options.apiOrigin, connection.secretKey).createCheckoutSession(input)
      if (!matchesSession(session, payment) || session.status !== 'open' || session.payment_status !== 'unpaid'
        || !checkoutUrl(session.url, this.options.apiOrigin) || !Number.isSafeInteger(session.expires_at)
        || session.expires_at * 1000 <= Date.now()) return
      if (await repo.record(payment, until, session.id, session.url, new Date(session.expires_at * 1000).toISOString())) return session.id
      const latest = await this.forResponse(payment.responseId)
      if (latest?.attempt === payment.attempt && latest.checkoutSessionId && latest.checkoutSessionId !== session.id) {
        await repo.conflict(payment.responseId, payment.attempt, session.id)
      }
    } catch {
      // The provider may have committed. Only the original claim can be retried.
    } finally { await repo.release(payment, until) }
  }

  async checkout(payment: PaymentRow, slug: string): Promise<PaymentReceipt> {
    const id = payment.checkoutSessionId ?? (payment.state === 'pending' ? await this.create(payment, slug) : undefined)
    const latest = await this.forResponse(payment.responseId)
    if (!latest || latest.attempt !== payment.attempt || (id && latest.checkoutSessionId !== id)) throw uncertainCheckout()
    if (latest.conflict) throw uncertainCheckout(latest.supportCode)
    if (settled(latest)) return { state: latest.state }
    if (!validSessionId(id) || id !== latest.boundSession || latest.endingAt || latest.endedAt || latest.paymentIntentId
      || !['pending','failed'].includes(latest.state) || !latest.returnTokenHash || !latest.checkoutExpiresAt
      || !(Date.parse(latest.checkoutExpiresAt) > Date.now()) || !checkoutUrl(latest.checkoutUrl, this.options.apiOrigin)) throw uncertainCheckout(latest.supportCode)
    return { state: latest.state, checkoutUrl: latest.checkoutUrl, checkoutSessionId: id }
  }

  /** An unpaid page that can still be ended, with its form and whether places are limited there. */
  async endable(sessionId: string) {
    const payment = await this.repository.match({ kind: 'session', sessionId })
    const page = payment && canEnd(payment) ? await this.repository.pageEnd(payment) : undefined
    return payment && page ? { payment, flowId: page.flowId, limited: page.limited } : undefined
  }

  async endCheckout(payment: PaymentRow, guard?: D1Sql) {
    const repo = this.repository.checkout
    const id = payment.checkoutSessionId
    const until = id && canEnd(payment) && await repo.beginEnd(payment, guard)
    if (until && id) try {
      const connection = await this.connections.payment().catch(() => undefined)
      if (connection && connection.secretKey.includes('_live_') === Boolean(payment.livemode)) {
        const stripe = stripeClient(this.options.apiOrigin, connection.secretKey)
        // After a lost reply or "already expired", read only this session.
        const remote = await stripe.expireCheckoutSession(id).catch(() => stripe.retrieveCheckoutSession(id).catch(() => undefined))
        const known = remote && remote.id === id && matchesSession(remote, payment) ? remote : undefined
        await this.repository.recordAnswer(payment, answerOf(known))
        if (known?.status === 'expired' && known.payment_status === 'unpaid') {
          if (!await repo.cancel(payment, until)) {
            // A lost compare-and-set can only report independently committed
            // evidence for the original session, never the provider reply.
            const owner = await repo.owner(id)
            if (owner?.responseId !== payment.responseId || owner.attempt !== payment.attempt) throw uncertainCheckout()
          }
        }
      }
    } finally { await repo.release(payment, until) }
    const latest = await this.forResponse(payment.responseId)
    if (!latest || latest.attempt !== payment.attempt || latest.checkoutSessionId !== id
      || latest.conflict || !(ended(latest) || settled(latest))) throw uncertainCheckout()
    return { state: latest.state }
  }

  /** An erased order leaves nothing a later payment could be matched to, so a checkout still open on it ends as well.
   * The erasure comes first and never waits for a yes from Stripe. */
  async endErased<T>(workspaceId: string, erased: Parameters<PaymentRepository['payable']>[1], erase: () => Promise<T>): Promise<T> {
    const open = await this.repository.payable(workspaceId, erased)
    const result = await erase()
    const connection = open.length && result !== false ? await this.connections.payment().catch(() => undefined) : undefined
    if (connection) {
      const stripe = stripeClient(this.options.apiOrigin, connection.secretKey), live = connection.secretKey.includes('_live_')
      await Promise.allSettled(open.filter(row => Boolean(row.livemode) === live).map(row => stripe.expireCheckoutSession(row.session)))
    }
    return result
  }

  /** Stripe webhook: the signature is verified over the raw body before anything is parsed. */
  async webhook(payload: string, signature: string | undefined): Promise<{ status: 200 | 400; outcome: string }> {
    const connection = await this.connections.payment().catch(() => undefined)
    if (!connection) return { status: 400, outcome: 'not-connected' }
    if (!await stripeSignatureValid(payload, signature, connection.webhookSecret, Math.floor(Date.now() / 1000))) return { status: 400, outcome: 'invalid-signature' }
    let parsed: unknown
    try { parsed = JSON.parse(payload) } catch { return { status: 400, outcome: 'invalid-event' } }
    const event = stripeEvent(parsed)
    if (!event) return { status: 400, outcome: 'invalid-event' }
    return this.apply(event, connection)
  }

  /** What Stripe reported, by a signed event or by its complete answer about one page (`read`), checked against the order before it changes anything. */
  private async apply(event: StripeEvent, connection: PaymentConnection, read?: ReadBy): Promise<{ status: 200 | 400; outcome: string }> {
    const object = event.data.object, text = (key: string) => typeof object[key] === 'string' ? object[key] as string : undefined
    const metadata = (object.metadata && typeof object.metadata === 'object' ? object.metadata : {}) as Record<string, unknown>
    const byAttempt = (): Extract<EventMatch, { kind: 'attempt' }> | undefined => typeof metadata.pencil_response === 'string' && /^\d+$/.test(String(metadata.pencil_attempt)) ? { kind: 'attempt', responseId: metadata.pencil_response, attempt: Number(metadata.pencil_attempt) } : undefined
    const session = (to: PaymentState, from: PaymentState[], extra: { paymentIntentId?: string | null; providerAmount?: number | null; discount?: number; tax?: number; total?: number } = {}) => validSessionId(text('id')) ? { match: { kind: 'session' as const, sessionId: text('id')! }, transition: { to, from, ...extra } } : undefined
    const details = object.total_details as Record<string, unknown> | undefined
    const amounts = { providerAmount: typeof object.amount_subtotal === 'number' ? object.amount_subtotal : null, discount: typeof details?.amount_discount === 'number' ? details.amount_discount : 0, tax: typeof details?.amount_tax === 'number' ? details.amount_tax : 0, total: typeof object.amount_total === 'number' ? object.amount_total : undefined }
    if(['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted'].includes(event.type)) {
      const match=byAttempt(),id=text('id'),status=event.type==='customer.subscription.deleted'?'canceled':text('status')
      if(!match || !id || !status || !['incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused'].includes(status))return {status:200,outcome:'ignored'}
      const payment=await this.repository.match(match)
      if(!payment || Boolean(payment.livemode)!==event.livemode)return {status:200,outcome:'ignored'}
      const settings=JSON.parse(payment.checkoutSettingsJson) as {mode?:string;interval?:string}
      if(settings.mode!=='subscription' && !(settings.mode==='donation' && settings.interval))return {status:200,outcome:'ignored'}
      return {status:200,outcome:await this.repository.subscriptionEvent(event,payment,id,status,new Date().toISOString())}
    }
    if(event.type==='charge.succeeded' && text('payment_intent')) {
      const payment=await this.repository.match({kind:'intent',intentId:text('payment_intent')!})
      if(!payment || Boolean(payment.livemode)!==event.livemode)return {status:200,outcome:'ignored'}
      const method=object.payment_method_details as {type?:unknown;card?:{last4?:unknown};us_bank_account?:{last4?:unknown}}|undefined
      if(method?.type!=='card' && method?.type!=='us_bank_account')return {status:200,outcome:'ignored'}
      const last4=method[method.type]?.last4
      await this.repository.recordMethod(payment.responseId,method.type,typeof last4==='string'&&/^\d{4}$/.test(last4)?last4:null)
      return {status:200,outcome:'applied'}
    }
    if (['charge.refunded', 'refund.created', 'refund.updated', 'refund.failed'].includes(event.type) && text('payment_intent')) {
      const payment = await this.repository.match({kind: 'intent', intentId: text('payment_intent')!})
      if (!payment || Boolean(payment.livemode) !== event.livemode) return {status: 200, outcome: 'ignored'}
      return refundWebhook(this.repository.refunds, payment, event, stripeClient(this.options.apiOrigin, connection.secretKey))
    }
    const paymentIntentId = text('payment_intent') ?? null
    // An exact signed settlement still wins if the expiry response arrived first.
    const payable: PaymentState[] = ['pending', 'failed', 'expired', 'cancelled']
    const handled = event.type === 'checkout.session.completed' ? object.payment_status === 'paid' ? session('paid', [...payable, 'processing'], { paymentIntentId, ...amounts }) : object.payment_status==='unpaid' ? session('processing',payable,{paymentIntentId}) : undefined
      : event.type === 'checkout.session.async_payment_succeeded' ? session('paid', [...payable, 'processing'], { paymentIntentId, ...amounts })
      : event.type === 'checkout.session.async_payment_failed' ? session('failed', ['pending','processing'], { paymentIntentId })
      : event.type === 'checkout.session.expired' && object.status === 'expired' && object.payment_status === 'unpaid' ? session('expired', ['pending', 'failed'])
      : event.type === 'payment_intent.payment_failed' && byAttempt() ? { match: byAttempt()!, transition: { to: 'failed' as const, from: ['pending' as const] } }
      : undefined
    if (!handled) return { status: 200, outcome: 'ignored' }
    const sessionId = handled.match.kind === 'session' ? handled.match.sessionId : undefined
    let payment = await this.repository.match(handled.match)
    const reference = byAttempt()
    if (sessionId && !payment) {
      const owner = await this.repository.checkout.owner(sessionId)
      const settlement = ['paid', 'processing'].includes(handled.transition.to)
      if (owner) {
        // The create may have committed between the two reads.
        payment = await this.repository.match({ kind: 'attempt', ...owner })
        if (!payment || payment.checkoutSessionId !== sessionId) {
          if (Boolean(owner.livemode) === event.livemode && settlement) {
            await this.repository.checkout.conflict(owner.responseId, owner.attempt, sessionId, event.id)
          }
          return { status: 200, outcome: 'ignored' }
        }
      } else if (reference && object.client_reference_id === reference.responseId) {
        payment = await this.repository.match(reference)
        if (!payment || Boolean(payment.livemode) !== event.livemode) return { status: 200, outcome: 'ignored' }
        // Before 0089 or after an archive restore we cannot prove an unknown
        // session belongs to the original create. Keep the signed reference
        // for reconciliation without crediting or reopening the order.
        if (!payment.operationHash) {
          if (settlement) await this.repository.checkout.conflict(payment.responseId, payment.attempt, sessionId, event.id)
          return { status: 200, outcome: 'ignored' }
        }
        // Signed settlement can arrive first. Metadata alone must never prove
        // the unpaid end of a create whose actual session is still unknown.
        if (!payment.checkoutSessionId && !settlement) return { status: 400, outcome: 'session-unconfirmed' }
      }
    }
    if (!payment || Boolean(payment.livemode) !== event.livemode) return { status: 200, outcome: 'ignored' }
    const transition = handled.transition
    if (sessionId && ((payment.checkoutSessionId && payment.checkoutSessionId !== sessionId)
      || (object.client_reference_id != null && object.client_reference_id !== payment.responseId)
      || (metadata.pencil_response !== undefined && metadata.pencil_response !== payment.responseId)
      || (metadata.pencil_attempt !== undefined && String(metadata.pencil_attempt) !== String(payment.attempt))
      || (payment.paymentIntentId && paymentIntentId && paymentIntentId !== payment.paymentIntentId))) {
      await this.repository.checkout.conflict(payment.responseId, payment.attempt, sessionId, event.id)
      return { status: 400, outcome: 'session-mismatch' }
    }
    if (transition.to === 'paid' && text('subscription') && !paymentIntentId) {
      if(!text('invoice'))return {status:400,outcome:'invoice-missing'}
      try {
        const invoice=await stripeClient(this.options.apiOrigin,connection.secretKey).retrieveInvoice(text('invoice')!)
        if(invoice.subscription!==text('subscription') || invoice.currency!=='usd' || invoice.amount_paid!==object.amount_total || !invoice.payment_intent)return {status:400,outcome:'invoice-mismatch'}
        transition.paymentIntentId=invoice.payment_intent
      }catch{return {status:400,outcome:'invoice-unavailable'}}
    }
    const checkout=JSON.parse(payment.checkoutSettingsJson) as {ach?:boolean;customDonation?:boolean;minimum?:number;maximum?:number}
    // A bank payment that failed for good holds no place. Its first message can still arrive after the last one.
    if(handled.transition.to==='processing' && (!checkout.ach || payment.state==='failed' && payment.paymentIntentId))return {status:200,outcome:'ignored'}
    const quotedAmount=checkout.customDonation ? Number.isSafeInteger(amounts.providerAmount) && amounts.providerAmount!>=checkout.minimum! && amounts.providerAmount!<=checkout.maximum! : amounts.providerAmount===payment.amount
    if (transition.to === 'paid' && (!quotedAmount || (object.currency !== undefined && object.currency !== 'usd')
      || ![amounts.providerAmount, amounts.discount, amounts.tax, amounts.total].every(value => Number.isSafeInteger(value) && value! >= 0)
      || amounts.total !== amounts.providerAmount! - amounts.discount + amounts.tax)) {
      await this.repository.checkout.conflict(payment.responseId, payment.attempt, sessionId!, event.id)
      return { status: 400, outcome: 'amount-mismatch' }
    }
    const outcome = await this.repository.applyEvent(event, payment, transition, new Date().toISOString(), sessionId, read)
    // Stripe delivers again when an answer took too long. The second delivery ends what the first could not.
    if (outcome !== 'unchanged' && transition.to === 'paid') await this.endOvertaken({ responseId: payment.responseId })
    return { status: 200, outcome }
  }

  /** The last place is gone: nobody else should still be able to pay for it. An end that Stripe does not
   * confirm stays visible as unconfirmed, and a settlement that got there first still counts. Without a form it covers
   * every form: the minute timer ends what is left when there were many, or an answer without payment took the place.
   * It also ends the pages whose time is over, so that a place is free again even when Stripe's event never comes. */
  async endOvertaken(form?: Parameters<PaymentRepository['overtaken']>[0]) {
    await Promise.allSettled((await this.repository.overtaken(form)).map(payment => this.endCheckout(payment)))
  }

  async testConnection() {
    const connection = await this.connections.payment()
    if (!connection) throw new ValidationError('Save a Stripe key and webhook signing secret first.')
    const stripe = stripeClient(this.options.apiOrigin, connection.secretKey)
    const checks = [
      ['checkout/sessions', 'write access to Checkout Sessions'],
      ['charges', 'read access to Charges'],
      ['refunds', 'write access to Refunds'],
    ] as const
    for (const [resource, permission] of checks) {
      try { await stripe.checkListAccess(resource) } catch (error) {
        if (!(error instanceof StripeRequestError)) throw new ValidationError('Stripe could not be reached. Try again.')
        if (error.status === 401) throw new ValidationError('Stripe refused the key. Check that it is complete and still active.')
        if (error.status === 403) throw new ValidationError(`Give the restricted key ${permission}.`)
        throw new ValidationError(`Stripe could not test the connection (${error.status}). Try again.`)
      }
    }
    return { message: `Stripe accepted the ${connection.secretKey.startsWith('rk_') ? 'restricted' : 'secret'} key in ${connection.secretKey.includes('_live_') ? 'live' : 'test'} mode.` }
  }
}
