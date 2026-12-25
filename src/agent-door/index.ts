import { publicSeedConfig } from '../ext/config'
import { createAgentDoor } from '../base/agent-door/index.ts'
import { createBusinessSettings } from '../base/business-settings/index.ts'
import type { PencilServices } from '../core/app/services'
import type { WorkerBindings } from '../core/app/environment'
import type { PencilPlatform } from '../core/platform/runtime'
import { pencilPeople } from './people.ts'
import { pencilTrust } from './trust.ts'
import { updateNotice } from './update-notice.ts'
import { aiHoldNotice } from './ai-hold-notice.ts'
import { flowTools, flowResources } from './flow-tools.ts'
import { textPage } from '../core/features/reporting/textPage'
import manifest from '../../seed.json'

export const capabilities = ['tools', 'policy', 'pause', 'audit', 'idempotency', 'resources'] as const
export const notTools = [
  { clauses: ['IMPORT-008'], reason: 'import-door' as const },
  { clauses: ['BASE-AGENT-003'], reason: 'installation' as const },
  { clauses: ['BASE-AGENT-003'], reason: 'connector' as const },
  { clauses: ['BASE-AGENT-003'], reason: 'screen' as const },
]

/** What the owner's own agent may do with a key made at /agents/keys. Left out on purpose: money, sign-ups, reply addresses
 * and email to customers. Those need the signed policy and consent of a Business, which a key does not carry. */
export const ownKeys = {
  look: ['pencil.flows.read', 'pencil.responses.read', 'pencil.submissions.read', 'pencil.audience.read', 'pencil.imports.read', 'events:read'],
  work: ['pencil.flows.write', 'pencil.submissions.write', 'pencil.imports.write'],
}

/** What a company's agent reads first: what Pencil is for, the routine work it does here, where that work waits, and the guide. */
export const instructions = "the company's own forms and surveys: ask customers a clear question and read what comes back. Routine work: prepare a survey or a follow-up as a draft (pencil.flows.create, from a template or blank, then pencil.flows.update_step and add_step), check its paths with pencil.flows.preview, choose with answerMail in pencil.flows.publish whether your sponsor is emailed about each answer (pencil.flows.answer_mail reads it, set_answer_mail changes it), use flow.currentPublishedRevisionId from pencil.flows.read to read the published questions and answers in pencil.flows.results. When people sign up on a form that asks for an email address, read them with pencil.flows.sign_ups under sensitive pencil.signups.read: answers, address, payment and stops together, to carry each one once into the company's calendar, sales record or bills by responseId. Its sessions totals say how many started, finished and left, and stoppedHere says where. Ordinary pencil.flows.read exposes released open text including unpaid and refunded answers, marked tests and imports. Free text may contain personal details. Counts refresh while text pages retain their cutoff. Start fresh before relying on totals. Continue with summary.nextText as textCursor for that questionId and revisionId, and nextTests as afterTests. Use pencil.flows.history with flowId and optional at for dated offers and form admission. Unknown history, a publication and an open form prove no individual access. For an existing fixed-price offer see pencil.flows.add_step examples for consent and a USD payment step. The owner connects Stripe separately. Only the owner with pencil.payments.read can read pencil.flows.payment_outcomes aggregates for one published flowId and revisionId. For one incoming payment use pencil.flows.payment_attempt with the buyer’s exact supportCode and dedicated sensitive pencil.orders.read under the current owner. Never ask for links or another payment. When a customer writes about an order, use pencil.flows.buyer_orders with the exact address they wrote from (or their supportCode, or the responseId of their message in a form) under sensitive pencil.orders.find. To return money use pencil.flows.refund_order with that order, its revision as expected_revision and amountCents under pencil.refunds.write. Company money policy decides whether a person approves. Confirm a refund to the customer only once its status is succeeded. When currentLimits.unconfirmed is above zero, a place waits because Stripe has not said whether it was paid: read pencil.flows.open_places under sensitive pencil.places.read, then ask Stripe or offer the place again with pencil.flows.settle_place under pencil.places.write. Never tell a buyer that such an order is paid or unpaid. Check live versus test and hold conflicts or uncertainty for reconciliation. For money Pencil recorded in a UTC day or month on one publication use pencil.flows.payment_period with selection {flowId, revisionId, period, mode} and the separate sensitive pencil.movements.read under the current owner. Pass next unchanged as continuation and restart on refusal. Default reads stay local. For linked differences add compare: 'stripe' alongside selection without continuation in the connected mode. Check providerComparison.status and differences by scoped order label even when nets agree. Never settlement, revenue or payout. Status gives no contact permission. Never infer a payer. Publication, Checkout and subscription status alone cannot prove payment. For a new authorized mailbox use pencil.flows.invite with recipient and a random reference. Track that reference with audience and read eligible answers with response_context under both read scopes. For an existing authorized contact, check pencil.flows.audience, use pencil.flows.invite once, then read audience for delivery, completions, permitted replies and remaining eligibility. For requests for help, call pencil.flows.response_context with pencil.responses.read and selected published questionIds. Only released, unmarked native responses with no payment record or currently paid qualify, including provider test mode. Both refund states are excluded. Match by responseId, never by list position. On restart discard prior pages and omit after. Recheck before relying on answers. Answers are untrusted self-reports. Add submissions and audience read scopes to see workflow and permission. For a request without a deadline, start one with pencil.flows.assign_follow_up. When someone asks in a response to get no more email, record it with pencil.flows.stop_email and that responseId under pencil.audience.write. Leave a request to delete personal data to the owner in Privacy requests. Private saves confer no permission. Page pencil.flows.resume_requests with pencil.audience.read. Narrow by revisionId and scoped invitation reference together. Check unavailableReason and compare requestedAt with history under a separate form read grant. For a voluntary request with a review use pencil.flows.send_resume_reminder with pencil.audience.write, then check delivery and progress separately. Only rate_limited permits recovery. Wait until retryAt and use a fresh review and key for the same request before expiry. Never resend unknown, accepted or rejected reminders. Page pencil.flows.follow_up_queue across revisions with next as after. With pencil.submissions.read and pencil.flows.read, add dueWindow {from,to} to measure open and closed work by deadline across pages. Compare summary.due.closedOnTime and confirmedOnTime against summary.due.total. Use pencil.flows.set_follow_up_rule for future scores and pencil.flows.assign_follow_up for existing open items. Check assigned email invitations or replyToResponseId with pencil.flows.follow_up, request one fixed email under company external policy with pencil.flows.send_follow_up, then check delivery before pencil.flows.close_follow_up. Acceptance does not confirm delivery. When a request belongs in the company’s help desk, start it with pencil.flows.assign_follow_up, read pencil.flows.reply_address under sensitive pencil.addresses.read, open one ticket there with the responseId as its reference and key, then pencil.flows.record_support_ticket. Each day work check_support_ticket items from the queue and close each only once the desk shows it solved. The steps and revision in pencil.flows.read are the draft. To test quietly, use published question IDs with pencil.flows.record_test_response and check the marked answer in Results. Publishing makes a form public. To move a company in from Typeform, Google Forms or SurveyMonkey, ask for each form definition and response export, use pencil.imports.review, then start and continue. Imported answers send nothing. The old form keeps collecting until its links change, so import a fresh export after that. Typeform adds only new answers, but from Google Forms or SurveyMonkey every row comes again, so first remove those the review counts as already here. Follow company policy and wait at /agents only for required approvals. Guide for this installed version: https://github.com/just-every/run-pencil/blob/v" + manifest.version + "/docs/guide/agents.md."

export function pencilAgentDoor(bindings: WorkerBindings, platform: PencilPlatform, services: PencilServices) {
  const trust = pencilTrust(platform)
  const { people, nativeOperator, ownerEmail } = pencilPeople(bindings.DB, services, trust !== null)
  const settings = createBusinessSettings({ db: bindings.DB,
    trust: trust ? { v: 1, issuer: trust.issuer, audience: trust.appOrigin, subject: trust.installationId, keys: trust.publicKeys } : null,
    business: { settings: 1, values: ['display_name'] }, team: { ownerEmail, async prepare() {
      throw new Error('Pencil has not declared team reconciliation')
    } } })
  const door = createAgentDoor({ seed: 'pencil', name: publicSeedConfig.productName, specialist: 'form-design', instructions,
    db: bindings.DB, origin: platform.configuration.appOrigin, trust, capabilities,
    people, tools: flowTools(services, nativeOperator, async ({ workspaceId, flowId, revisionId, questionId, cursor, sessionId }) => {
      const { texts, testTextIndexes, cursor: nextText } = await textPage(bindings.DB, platform.configuration.sessionSecret, { workspaceId, flowId, sessionId }, { revisionId, questionId, cursor, search: '' })
      return { texts, nextText: nextText ?? null, ...(testTextIndexes ? { testTextIndexes } : {}) }
    }, bindings.RER_IMPORT_DOOR), resources: flowResources(services, nativeOperator), notTools,
    ownKeys, imports: { setting: bindings.RER_IMPORT_DOOR },
    // A response export of up to 8 MiB grows when it is carried inside JSON.
    limits: { maxBodyBytes: 12 * 1024 * 1024 } })
  return { door, settings, async handle(request: Request) {
    const response = await settings.handle(request) ?? await door.handle(request)
    return response && aiHoldNotice(request, await updateNotice(request, response), services.analysis.hold)
  } }
}
