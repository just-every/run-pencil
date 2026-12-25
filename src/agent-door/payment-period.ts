import { nativeId as id } from './ids'
import { paymentAccess } from './payment-attempt'
import { reportSession } from './report-session'
import type { JsonSchema, JsonSchemaObject, ToolContext } from '../base/agent-door/index.ts'
import { ToolRefusal } from './refusal'
import type { PencilServices } from '../core/app/services'
import { ValidationError } from '../core/shared/errors'
import { periodWindow, periodPattern, periodRestart, type PeriodSelection } from '../core/shared/payment-period'

export const periodTool = 'pencil.flows.payment_period'
/** A separate sensitive grant: the lifetime aggregate grant never confers dated money. */
export const periodScope = 'pencil.movements.read'

const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const count = { type: 'integer', minimum: 0 }
const cents = { type: 'integer' }
const tally = object({ count, cents: count })
const instant = { type: 'string', format: 'date-time' }
const selection = object({ flowId: id, revisionId: id, period: { type: 'string', pattern: periodPattern.source }, mode: { enum: ['test', 'live'] } }, ['flowId', 'period', 'mode'])
const window = object({ start: instant, end: instant, timezone: { const: 'UTC' } })

export const periodRead = {
  verb: 'payment_period', title: 'Read a UTC day or month, optionally comparing linked Stripe orders', readOnly: true,
  scope: periodScope, clauses: ['PAY-001', 'PAY-005'],
  description: 'Current owner delegation with the separate sensitive pencil.movements.read grant. selection names a published flowId, a whole UTC day (YYYY-MM-DD) or month (YYYY-MM) and test or live mode. Leave out revisionId for the whole form: every published version together, which is what a form took in a month. Add revisionId for one version alone. By default reads only Pencil’s recorded movements without a provider call: captures, refunds (including refunds of orders placed before the period), refund reversals, unclassified adjustments and their recorded net in USD cents. Test mode is simulated, never money. unattributed movements have no provable mode and are outside the net. lastChangeDated counts upgraded rows dated by their last state change. A partial status returns only next: pass it unchanged as continuation with the same selection. On a refusal discard partial work and start again without continuation. Default providerComparison is not_checked. To check linked orders explicitly send compare: "stripe" alongside selection, without continuation, in the connected mode. This reads Stripe charges and refunds by creation date. Require providerComparison.status matched or differences. Inspect differences even at equal nets. Each order label groups differences only within this selection and delegation. No unrelated activity, payer, answer, code or provider ID. No settlement, revenue, payout, refund or payment authority.',
  inputSchema: object({ selection, compare: { const: 'stripe' }, continuation: { type: 'string', minLength: 1, maxLength: 16000 } }, ['selection']),
  outputSchema: { type: 'object', anyOf: [
    object({ status: { const: 'acknowledged' } }),
    object({ status: { const: 'complete' }, selection, window, observedAt: instant, currency: { const: 'usd' },
      simulated: { type: 'boolean' }, recordedNetCents: cents, next: { type: 'null' },
      providerComparison: object({ provider: { const: 'stripe' }, coverage: { const: 'linked_subset' },
        status: { enum: ['matched', 'differences'] }, capturedCents: count, refundedCents: count, netCents: cents,
        differences: { type: 'array', items: object({ order: { type: 'string' }, kind: { enum: [
          'capture_not_at_provider', 'charge_not_recorded', 'capture_amount_differs', 'capture_timing', 'charge_incompatible', 'refund_differs',
        ] }, recordedCents: cents, providerCents: cents }) } }) }),
    object({ status: { const: 'partial' }, selection, window, next: { type: 'string' } }),
    object({ status: { const: 'complete' }, selection, window, observedAt: instant, basis: { const: 'recorded_movements' },
      simulated: { type: 'boolean' }, currency: { const: 'usd' }, captures: tally,
      refunds: object({ count, cents: count, orderBeforePeriod: tally }), refundReversals: tally,
      adjustments: object({ count, cents }), recordedNetCents: cents, unattributed: object({ count, cents }),
      underReview: object({ count, cents }), excludedMovements: count, lastChangeDated: count, providerComparison: { const: 'not_checked' }, next: { type: 'null' } }),
  ] } satisfies JsonSchema,
  classification: async (args: Record<string, unknown>, ctx: ToolContext) => {
    if (ctx.person.role !== 'owner' || ctx.door !== 'mcp' || !ctx.consent) throw new ToolRefusal('forbidden')
    return [{ class: 'sensitive' as const, facts: { measure: 1, kind: args.compare ? 'payment_comparison' : 'payment_period' } }]
  },
}

/** Every part rechecks the delegation, grant, consent and approval in the
 * page's own database snapshot. A continuation is bound to the same session. */
export async function readPeriodForAgent(services: PencilServices, workspaceId: string, args: { selection: PeriodSelection; continuation?: string; compare?: 'stripe' }, ctx: ToolContext) {
  const access = paymentAccess(ctx, periodTool, periodScope)
  const principal = JSON.stringify([await reportSession(ctx), ctx.agent.specialist])
  if (args.compare === 'stripe') {
    if (args.continuation || !periodWindow(args.selection.period)) throw new ToolRefusal('invalid_arguments')
    try {
      return await services.payments.linkedPeriod(workspaceId, principal, { selection: args.selection, access })
    } catch (error) {
      if (error instanceof ValidationError) throw new ToolRefusal(error.code, error.message, { message: error.message })
      throw error
    }
  }
  try {
    return await services.payments.period({ workspaceId, principal, selection: args.selection, continuation: args.continuation, access })
  } catch (error) {
    // Never echo a position or the reason a selection changed.
    if (error instanceof ValidationError) {
      if (error.message === periodRestart) throw new ToolRefusal(error.code, periodRestart, { message: periodRestart })
      throw new ToolRefusal('invalid_arguments', 'Choose a real UTC day or month.')
    }
    throw error
  }
}
