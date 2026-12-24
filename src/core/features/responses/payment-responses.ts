import { closedFlowFor, heldFlowFor } from '../../shared/closedFlow'
import { ulid } from 'ulid'
import { evaluateCalculations } from '../../shared/calculations'
import { completionRedirect } from '../../shared/completionRedirect'
import { FlowClosedError, NotFoundError, RateLimitError, type ClosedFlow } from '../../shared/errors'
import { revisionBranchSelection, revisionReviewEnabled } from '../../shared/flowPolicies'
import { formSettings, hiddenAnswers, normalizeHidden, type ResponseContext } from '../../shared/hiddenFields'
import { presentationOrder, presentFlow } from '../../shared/presentationOrder'
import { publicChoices, publicRules, publicSteps, type FlowRepository, type StoredChoice, type StoredStep } from '../flows'
import { canEnd, ended, settled, uncertainCheckout, type PaymentAttempt, type PaymentRow, type PaymentService } from '../payments'
import { issueLoadTime } from '../traffic'
import { runtimeAnswerValue, storedAnswerValue } from './answerStorage'
import { validatePathAnswers, type AnswerInput } from './path'
import { completionReceipt } from './receipt'
import type { ResponseRepository } from './repository'

const support = (payment: PaymentRow) => payment.supportCode ? { supportCode: payment.supportCode } : {}

type ResponseRow = NonNullable<Awaited<ReturnType<ResponseRepository['findResponseBySession']>>>
export type PaymentSubmission = { slug: string; idempotencyKey: string; replaceCheckout?: string; answers: AnswerInput[]; hidden?: Record<string, unknown>; opener?: string }
export const leftUnpaid = 'Several payments started from your network today were not finished, so the last places are kept for others. Try again tomorrow, or ask the business.'
type Rebind = { sessionId: string; sessionTokenHash: string; invitationToken: string }
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
/** PAY-001's respondent side of RESP-007, RESP-011 and RESP-012: commit pending, pay on Stripe Checkout, come back,
 * or replace an unpaid attempt so that one session (or one invitation) keeps one response. */
export class PaymentResponses {
  constructor(private readonly flows: FlowRepository, private readonly responses: ResponseRepository, readonly payments: PaymentService, private readonly loadTimeSecret: string) {}

  /** Recomputed from the published revision before anything commits: no connection, or a total outside the step's limits, refuses. */
  async attempt(responseId: string, attempt: number, steps: StoredStep[], choices: StoredChoice[], path: { paymentStepId: string; completionStepId: string; accepted: AnswerInput[] }, calculations: Record<string, unknown>): Promise<PaymentAttempt> {
    const connection = await this.payments.connection()
    const graph = { steps: publicSteps(steps), choices: publicChoices(steps, choices) }
    const quote = this.payments.quote(graph.steps.find(step => step.id === path.paymentStepId)!, graph, Object.fromEntries(path.accepted.map(answer => [answer.stepId, answer.value])), calculations)
    return this.payments.attempt({ responseId, attempt, stepId: path.paymentStepId, completionStepId: path.completionStepId, quote, connection })
  }

  async checkoutReceipt(response: { id: string; state: 'released' | 'quarantined' }, slug: string, idempotent: boolean, attempt: number) {
    const payment = await this.payments.forResponse(response.id)
    if (!payment || payment.attempt !== attempt) throw uncertainCheckout()
    if (payment.conflict || await this.payments.placeless(response.id)) throw uncertainCheckout(payment.supportCode)
    let receipt = await this.payments.checkout(payment, slug)
    // The last place can be paid for while this checkout was being made. Whoever sees it second ends it.
    if (receipt.checkoutUrl && (await this.responses.checkoutAdmission(response.id)).placeGone) {
      const open = await this.payments.forResponse(response.id)
      if (!open || open.attempt !== attempt) throw uncertainCheckout()
      receipt = await this.payments.endCheckout(open).catch(() => { throw uncertainCheckout(open.supportCode) })
      const latest = await this.payments.forResponse(response.id)
      if (latest && ended(latest)) return this.endedReceipt(response, latest, idempotent, true)
    }
    if (!receipt.checkoutUrl) {
      const retained = await this.responses.findResponse(response.id)
      if (!retained) throw uncertainCheckout()
      const completion = await completionReceipt(this.flows, this.responses, retained)
      const latest = await this.payments.forResponse(response.id)
      if (!latest || latest.attempt !== attempt || !settled(latest) || latest.conflict) throw uncertainCheckout()
      return { ...completion, ...support(latest), redirectUrl: latest.state === 'paid' ? completion.redirectUrl : null, payment: { state: latest.state } }
    }
    return { responseId: response.id, idempotent, disposition: response.state, completionStepId: null, redirectUrl: null, ...support(payment), payment: receipt }
  }

  /** The page for a buyer whose ended checkout this form would not let them start again: closed, or every place left is held for now. */
  private async closedTo(responseId: string): Promise<ClosedFlow | undefined> {
    const admission = await this.responses.checkoutAdmission(responseId)
    if (admission.replaceable) return undefined
    const response = await this.responses.findResponse(responseId)
    const [flow, revision] = response ? await Promise.all([this.flows.findFlow(response.flowId), this.flows.findRevisionById(response.revisionId)]) : []
    if (!flow || !revision) throw new NotFoundError('This response is no longer available.')
    if (!admission.shut) {
      const held = await this.responses.held(flow.id, admission.collectorId ?? undefined)
      if (held) return heldFlowFor({ title: revision.title, slug: flow.slug }, held)
      // The place that was held a moment ago is free again.
      if ((await this.responses.checkoutAdmission(responseId)).replaceable) return undefined
    }
    return closedFlowFor(revision, flow.slug)
  }

  /** PAY-001: the checkout this browser left open on the same form ends before it opens another one. Not where places are unlimited. */
  async endOwn(flowId: string, session: string) {
    const open = await this.payments.endable(session)
    if (open?.limited && open.flowId === flowId) await this.payments.endCheckout(open.payment).catch(() => { throw uncertainCheckout(open.payment.supportCode) })
  }

  private async endedReceipt(response: { id: string; state: 'released' | 'quarantined' }, payment: PaymentRow, idempotent: boolean, own: boolean) {
    const closedFlow = await this.closedTo(response.id)
    return {
      responseId: response.id, idempotent, disposition: response.state, completionStepId: null, redirectUrl: null,
      ...(own ? support(payment) : {}), ...(closedFlow ? { closedFlow } : {}),
      payment: { state: payment.state, endedCheckout: payment.checkoutSessionId },
    }
  }

  // Another invitation session cannot take over an open or unresolved attempt.
  // Even after a verified end, replaying a submission only reports that end.
  async settle(response: ResponseRow, input: PaymentSubmission, rebind?: Rebind) {
    const payment = await this.payments.forResponse(response.id)
    if (!payment) {
      if (rebind || input.replaceCheckout) throw uncertainCheckout()
      return completionReceipt(this.flows, this.responses, response)
    }
    const replay = payment.attempt === 1 ? !input.replaceCheckout : !!payment.previousSession && input.replaceCheckout === payment.previousSession
    if (!ended(payment)) {
      if (rebind || (!replay && !(settled(payment) && input.replaceCheckout === payment.checkoutSessionId))) throw uncertainCheckout()
      return this.checkoutReceipt(response, input.slug, true, payment.attempt)
    }
    if (!input.replaceCheckout || replay) return this.endedReceipt(response, payment, true, !rebind && replay)
    if (input.replaceCheckout !== payment.checkoutSessionId) throw uncertainCheckout()
    return this.replace(response, payment, input, rebind)
  }

  private async replace(response: ResponseRow, payment: PaymentRow, input: PaymentSubmission, rebind?: Rebind) {
    const [{ steps, choices, rules }, revision, flow] = await Promise.all([this.flows.getRevisionGraph(response.revisionId), this.flows.findRevisionById(response.revisionId), this.flows.findFlow(response.flowId)])
    if (!revision || !flow || flow.slug !== input.slug) throw new NotFoundError('This response does not belong to the requested flow.')
    const settings = formSettings(revision.formSettingsJson), previous = JSON.parse(response.contextJson ?? '{}') as ResponseContext
    const context: ResponseContext = { ...normalizeHidden(settings, input.hidden ?? {}), identityMode: previous.identityMode ?? settings.identityMode }
    if (previous.verifiedEmail) context.verifiedEmail = previous.verifiedEmail
    if (previous.verifiedSubject) context.verifiedSubject = previous.verifiedSubject
    if (previous.presentedOrder) context.presentedOrder = previous.presentedOrder
    const path = validatePathAnswers(steps, choices, rules, input.answers, revisionBranchSelection(revision.policySnapshotJson), hiddenAnswers(context), settings)
    if (settings.calculations?.length) context.calculations = evaluateCalculations(settings.calculations, Object.fromEntries(path.accepted.map(answer => [answer.stepId, answer.value])), context.hidden)
    const next = path.paymentStepId ? await this.attempt(response.id, payment.attempt + 1, steps, choices, { ...path, paymentStepId: path.paymentStepId }, context.calculations ?? {}) : undefined
    const now = new Date().toISOString()
    const replaced = await this.responses.replaceUnpaidResponse({
      response, attempt: payment.attempt, session: payment.checkoutSessionId!, contextJson: JSON.stringify(context), completionStepId: path.completionStepId, payment: next, opener: input.opener, now,
      answers: path.accepted.map(answer => ({ id: ulid(), responseId: response.id, stepId: answer.stepId, valueJson: JSON.stringify(storedAnswerValue(steps.find(step => step.stableId === answer.stepId)!, answer.value)), createdAt: now, updatedAt: now })),
      ...(rebind ? { rebind: { ...rebind, idempotencyKey: input.idempotencyKey, reachedStepIds: path.reachedStepIds } } : {}),
    })
    if (!replaced) {
      const current = await this.payments.forResponse(response.id)
      if (!rebind && current?.attempt === payment.attempt && settled(current)) return this.checkoutReceipt(response, input.slug, true, current.attempt)
      const closed = await this.closedTo(response.id)
      if (closed) throw new FlowClosedError(closed)
      if (next && input.opener && await this.responses.heldLongEnough(flow.id, input.opener)) throw new RateLimitError(leftUnpaid)
      throw uncertainCheckout()
    }
    if (next) return this.checkoutReceipt(response, flow.slug, false, next.attempt)
    const redirectUrl = completionRedirect({ steps: publicSteps(steps), choices: publicChoices(steps, choices), branchRules: publicRules(rules), formSettings: settings, hiddenContext: context }, path.completionStepId, Object.fromEntries(path.accepted.map(answer => [answer.stepId, answer.value])))
    return { responseId: response.id, idempotent: false, disposition: response.state, completionStepId: path.completionStepId, redirectUrl: response.state === 'released' ? redirectUrl : null }
  }

  async returnPayment(slug: string, token: string, statusOnly = false) {
    const payment = await this.payments.byReturnToken(await this.payments.returnTokenHash(token))
    if (!payment || payment.slug !== slug) throw new NotFoundError('This payment link is unavailable. Do not pay again. Check with the business.')
    if (payment.conflict && !statusOnly) throw uncertainCheckout()
    return payment
  }

  // The navigation outcome comes from a URL. Only persisted provider evidence
  // decides what the buyer sees. A landing makes no provider call, with one exception: where places are limited, whoever
  // leaves by the cancel link gives the place back, so that landing ends this one unpaid page. After a refused card the
  // same page stays open for another try, and the place with it.
  async returnFromCheckout(input: { slug: string; token: string; outcome: 'success' | 'cancel' }) {
    const read = () => this.returnPayment(input.slug, input.token)
    let payment = await this.returnPayment(input.slug, input.token, true)
    if (input.outcome === 'cancel' && payment.state === 'pending' && payment.checkoutSessionId && (await this.payments.endable(payment.checkoutSessionId))?.limited) {
      // Without a yes from Stripe the page stays unconfirmed, and holds its place.
      await this.payments.endCheckout(payment).catch(() => undefined)
      payment = await this.returnPayment(input.slug, input.token, true)
    }
    if (payment.conflict || (!settled(payment) && !ended(payment))) {
      // Stripe's signed event says the card was refused. The same open session can take only one payment, so the buyer may go back to it.
      // After a success link, a newer payment may still be waiting for its event: stay with the caution.
      // Once somebody else has the last place, nobody is sent back to pay for it.
      const { placeGone } = await this.responses.checkoutAdmission(payment.responseId)
      const refused = !placeGone && input.outcome === 'cancel' && payment.state === 'failed' && !payment.conflict ? await this.payments.checkout(payment, input.slug).catch(() => undefined) : undefined
      return { state: 'unconfirmed' as const, canEnd: canEnd(payment), ...support(payment), ...(placeGone ? { placeGone } : {}), ...(refused?.checkoutUrl ? { checkoutUrl: refused.checkoutUrl } : {}) }
    }
    const response = await this.responses.findResponse(payment.responseId)
    if (!response) throw uncertainCheckout()
    const [{ steps, choices, rules }, revision, flow, answers] = await Promise.all([this.flows.getRevisionGraph(response.revisionId), this.flows.findRevisionById(response.revisionId), this.flows.findFlow(response.flowId), this.responses.getRetainedResponseAnswers(response.id)])
    if (!revision || !flow || !answers) throw new NotFoundError('This response is no longer available.')
    const settings = formSettings(revision.formSettingsJson), context = JSON.parse(response.contextJson ?? '{}') as ResponseContext
    const graph = { steps: publicSteps(steps), choices: publicChoices(steps, choices) }, fresh = presentationOrder(graph)
    const flowView = { ...presentFlow({ formSettings: settings, reviewBeforeSubmit: revisionReviewEnabled(revision.policySnapshotJson), branchSelection: revisionBranchSelection(revision.policySnapshotJson), flow: { id: flow.id, slug: flow.slug, title: revision.title },
      revision: { id: revision.id, number: revision.number, publishedAt: revision.publishedAt, deadlineAt: revision.deadlineAt, targetCompletedResponses: revision.targetCompletedResponses }, ...graph, branchRules: publicRules(rules) },
      { choices: { ...fresh.choices, ...context.presentedOrder?.choices }, blocks: { ...fresh.blocks, ...context.presentedOrder?.blocks } }), hiddenContext: context }
    const values = answers.map(answer => ({ stepId: answer.stepId, value: runtimeAnswerValue(steps.find(step => step.stableId === answer.stepId), JSON.parse(answer.valueJson)) }))
    if (ended(payment)) {
      const closed = await this.closedTo(response.id)
      if (closed) {
        const latest = await read()
        if (ended(latest)) return { state: 'closed' as const, ...support(latest), payment: { state: latest.state }, closedFlow: closed }
      }
      const sessionToken = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
      const loadTime = await issueLoadTime(this.loadTimeSecret, revision.id)
      const rotated = await this.responses.rotateSessionToken(response.id, payment.attempt,
        hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionToken))))
      const latest = await read()
      if (rotated && ended(latest)) {
        return { state: 'open' as const, ...support(latest), payment: { state: latest.state }, replaceCheckout: latest.checkoutSessionId,
          flow: flowView, sessionId: response.sessionId, sessionToken, revisionId: revision.id, answers: values,
          currentStepId: payment.stepId, idempotencyKey: response.idempotencyKey, loadTime }
      }
      if (!settled(latest)) throw uncertainCheckout()
    }
    const receipt = await completionReceipt(this.flows, this.responses, response)
    const latest = await read()
    if (!settled(latest)) throw uncertainCheckout()
    // The last page of the form may promise the place. Whoever paid without one hears that instead.
    if (await this.payments.placeless(response.id)) return { state: 'unconfirmed' as const, canEnd: false, withoutPlace: true, ...support(latest) }
    return { state: 'completed' as const, ...support(latest), payment: { state: latest.state }, flow: flowView, answers: values,
      completionStepId: receipt.completionStepId, redirectUrl: latest.state === 'paid' ? receipt.redirectUrl : null }
  }
}
