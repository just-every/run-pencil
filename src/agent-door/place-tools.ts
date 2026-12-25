import { nativeId as id } from './ids'
import { limitDollars, limitNote, wholeDollars } from './money'
import { paymentAccess } from './payment-attempt'
import { ToolRefusal } from './refusal'
import type { JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from '../base/agent-door/index.ts'
import type { PencilServices } from '../core/app/services'
import type { OpenPlace } from '../core/features/payments'
import { formatUsd } from '../core/shared/payments'
import { momentInWords } from '../core/shared/timeZone'

export const openPlacesTool = 'pencil.flows.open_places', settlePlaceTool = 'pencil.flows.settle_place'
/** Separate grants: no existing payment read lists single orders, and none decides about a place. */
export const openPlacesScope = 'pencil.places.read', settlePlaceScope = 'pencil.places.write'

type Args = Record<string, unknown>
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const text = { type: 'string' }, instant = { type: 'string', format: 'date-time' }, count = { type: 'integer', minimum: 0 }
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const place = object({ order: id, flowId: id, form: text, placedAt: instant, question: { enum: ['unconfirmed', 'paid_without_place'] },
  place: { enum: ['held', 'offered_again', 'none'] }, stripe: { enum: ['no_answer', 'paid', 'bank', 'free', 'conflicting', 'recorded'] },
  askedAt: nullable(instant), offeredAgainAt: nullable(instant), payableUntil: nullable(instant), attempt: count,
  environment: { enum: ['live', 'test'] }, currency: { const: 'usd' }, amountCents: count, refundedCents: count, revision: text })

const ownerOnly = (ctx: ToolContext) => {
  if (ctx.person.role !== 'owner' || ctx.door !== 'mcp' || !ctx.consent) throw new ToolRefusal('forbidden')
}

export function placeTools(services: PencilServices, operator: (ctx: ToolContext) => Promise<{ id: string; workspaceId: string }>, native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const { payments } = services
  const one = async (args: Args, ctx: ToolContext): Promise<OpenPlace> => {
    const [found] = (await native(async () => payments.openPlaces((await operator(ctx)).workspaceId, String(args.order)))).places
    if (!found) throw new ToolRefusal('NOT_FOUND', 'Nobody has to decide about this order now. Read open_places again.')
    if (found.question !== 'unconfirmed') throw new ToolRefusal('order_paid', 'This order is paid and has no place. Refund it with pencil.flows.refund_order, or ask the owner to set more places.')
    return found
  }
  return [
    { name: openPlacesTool, title: 'Find places that wait for a decision', readOnly: true, scope: openPlacesScope, classes: ['sensitive'], acknowledges: true, clauses: ['PAY-001', 'RESP-009'],
      description: 'Current owner delegation with sensitive pencil.places.read. Lists, oldest first and at most 100, the orders on forms with limited places that somebody has to decide about. question unconfirmed: the time to pay is over by an hour or more (14 days for a bank payment) and Stripe has not said how it ended. Never tell anyone that such an order is paid or unpaid. place held: nobody else can buy it. offered_again: the owner gave up the hold, and the payment is still open. stripe is what Stripe said when asked last, at askedAt: no_answer, paid (its signed message never came, so the order does not count yet), bank (a bank payment is on its way), free (finished with nothing to pay), conflicting (does not match the order). question paid_without_place: paid, but the form has no place left for it. Its confirmation email waits. Pass its order and revision to refund_order for a refund, or ask the owner for more places. Tell the owner about both. No names, addresses or answers, and no provider call.',
      inputSchema: object({}), outputSchema: { type: 'object', anyOf: [object({ status: { const: 'acknowledged' } }), object({ status: { const: 'complete' }, timeZone: text, places: { type: 'array', items: place }, more: { type: 'boolean' } })] },
      classify: async (_args, ctx) => { ownerOnly(ctx); return [{ class: 'sensitive', facts: { measure: 1, kind: 'open_places' } }] },
      run: async (_args, ctx) => {
        const person = await operator(ctx)
        const { disclose, places, more } = await native(() => payments.openPlaces(person.workspaceId, undefined, { operatorId: person.id, delegation: paymentAccess(ctx, openPlacesTool, openPlacesScope) }))
        if (!disclose) return { result: { status: 'acknowledged' } }
        return { result: { status: 'complete', timeZone: (await services.workspace.getSettings(person.workspaceId)).timeZone, places, more } }
      } },
    wholeDollars({ name: settlePlaceTool, title: 'Settle a place that Stripe left open', readOnly: false, scope: settlePlaceScope, classes: ['money'], clauses: ['PAY-001', 'RESP-009'],
      description: 'Current owner delegation with pencil.places.write. For one unconfirmed order from open_places: pass its order, and its revision as expected_revision. decision ask_stripe asks Stripe about this one checkout. Outcome paid: Stripe’s records prove the whole payment (this order, amount, currency, charge, refunds, no dispute), so it is recorded, the order counts, and its confirmation email goes out if the form sends one and has a place for it. unpaid: nobody paid, and the place is free. bank: a bank payment is on its way. check_stripe: Stripe says paid, but its records leave something open or do not match, so no payment was recorded. nothing_due and unanswered: nothing changed. The message says why. decision offer_again asks Stripe first as well, and only while Stripe says neither paid nor unpaid gives up the hold, so that somebody else can buy the place. If the first buyer did pay, two people have paid for one place and one needs a refund. So offer again only after the owner saw in Stripe that nobody paid, and say so in reason. A checkout that Stripe calls paid is not offered again before the owner refunded it in full in Stripe. Both decisions count as money, up to the price of the order, and company policy decides who approves. Charges and refunds nobody, and never records a payment on your word.',
      inputSchema: object({ order: id, decision: { enum: ['ask_stripe', 'offer_again'] }, reason: { type: 'string', minLength: 1, maxLength: 300, description: 'Needed for offer_again: how you know that nobody paid. No personal details.' } }, ['order', 'decision']),
      outputSchema: object({ order: id, outcome: { enum: ['paid', 'unpaid', 'bank', 'nothing_due', 'check_stripe', 'unanswered', 'offered'] }, message: text }),
      target: async args => ({ kind: 'order', id: String(args.order) }),
      revisionType: 'string', revision: async (args, ctx) => (await one(args, ctx)).revision,
      classify: async (args, ctx, completed) => {
        ownerOnly(ctx)
        // Asking can record a payment, and offering can sell the place twice. Both stand for the money of this order.
        if (args.decision === 'offer_again' && !args.reason) throw new ToolRefusal('invalid_arguments', 'Say in reason how you know that nobody paid.')
        // A repeated key reads its first answer, also when the order is settled by then.
        const amount = completed ? 0 : (await one(args, ctx)).amountCents
        return [{ class: 'money', facts: { measure: limitDollars(amount), currency: 'USD', counterparty: 'known' } }]
      },
      summary: async (args, ctx) => {
        const current = await one(args, ctx), { workspaceId } = await operator(ctx), { timeZone } = await services.workspace.getSettings(workspaceId)
        const placed = [`Order over ${formatUsd(current.amountCents)}, submitted on ${momentInWords(current.placedAt, timeZone)}.`, ...limitNote(current.amountCents)]
        return { target: { id: current.order, name: current.form }, amount: { value: current.amountCents / 100, currency: 'USD' }, items: args.decision === 'offer_again'
          ? [...placed, 'Offers the place of this order to somebody else, although Stripe has not said whether it was paid.', 'If it was paid after all, two people have paid for one place and one needs a refund. Check the payment in Stripe before you say yes.',
            'Stripe is asked once more first. If it says paid or unpaid, that counts instead.', `Reason: ${args.reason}`]
          : [...placed, ...(current.environment === 'test' ? ['Test mode. No real money moves.'] : []), 'Asks Stripe how this checkout ended. Only if Stripe’s own records prove that this order was paid is the payment recorded. The order then counts, and its confirmation email goes out if the form has a place for it. If nobody paid, the place is free.', 'Nothing is charged or refunded.', ...(args.reason ? [`Reason: ${args.reason}`] : [])] }
      },
      run: async (args, ctx) => {
        await one(args, ctx)
        const person = await operator(ctx), guard = paymentAccess(ctx, settlePlaceTool, settlePlaceScope)
        return { result: { order: String(args.order), ...await native(() => payments.settlePlace({ workspaceId: person.workspaceId, operatorId: person.id, order: String(args.order), offerAgain: args.decision === 'offer_again', guard })) } }
      } }),
  ]
}
