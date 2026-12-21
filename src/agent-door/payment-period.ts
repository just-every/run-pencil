import { paymentAccess } from './payment-attempt'
import { reportSession } from './report-session'
import { ToolRefusal, type JsonSchema, type JsonSchemaObject, type ToolContext } from '../base/agent-door/index.ts'
import type { PencilServices } from '../core/app/services'
import { ValidationError } from '../core/shared/errors'
import { periodPattern, periodRestart, type PeriodSelection } from '../core/shared/payment-period'

export const periodTool = 'pencil.flows.payment_period'
/** A separate sensitive grant: the lifetime aggregate grant never confers dated money. */
export const periodScope = 'pencil.movements.read'

const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const id = { anyOf: [{ type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' }, { type: 'string', pattern: '^i_[a-f0-9]{28}$' }] }
const count = { type: 'integer', minimum: 0 }
const cents = { type: 'integer' }
const tally = object({ count, cents: count })
const instant = { type: 'string', format: 'date-time' }
const selection = object({ flowId: id, revisionId: id, period: { type: 'string', pattern: periodPattern.source }, mode: { enum: ['test', 'live'] } })
const window = object({ start: instant, end: instant, timezone: { const: 'UTC' } })

export const periodRead = {
  verb: 'payment_period', title: 'Read recorded money for a UTC day or month', readOnly: true,
  scope: periodScope, clauses: ['PAY-001', 'PAY-005'],
  description: 'Current owner delegation with the separate sensitive pencil.movements.read grant. selection names one published flowId and revisionId, a whole UTC day (YYYY-MM-DD) or month (YYYY-MM) and test or live mode. Returns Pencil’s recorded movements only: captures, refunds (including refunds of orders placed before the period), refund reversals, unclassified adjustments and their recorded net in USD cents. Test mode is simulated, never money. unattributed movements have no provable mode and are outside the net. lastChangeDated counts upgraded rows dated by their last state change. A partial status returns only next: pass it unchanged as continuation with the same selection. On a refusal discard partial work and start again without continuation. providerComparison is always not_checked: provider comparison stays with the native owner. Not settlement, revenue or payout. No payer, answer, code or identifier. No provider call, refund or payment action.',
  inputSchema: object({ selection, continuation: { type: 'string', minLength: 1, maxLength: 16000 } }, ['selection']),
  outputSchema: { type: 'object', anyOf: [
    object({ status: { const: 'acknowledged' } }),
    object({ status: { const: 'partial' }, selection, window, next: { type: 'string' } }),
    object({ status: { const: 'complete' }, selection, window, observedAt: instant, basis: { const: 'recorded_movements' },
      simulated: { type: 'boolean' }, currency: { const: 'usd' }, captures: tally,
      refunds: object({ count, cents: count, orderBeforePeriod: tally }), refundReversals: tally,
      adjustments: object({ count, cents }), recordedNetCents: cents, unattributed: object({ count, cents }),
      excludedMovements: count, lastChangeDated: count, providerComparison: { const: 'not_checked' }, next: { type: 'null' } }),
  ] } satisfies JsonSchema,
  classification: async (_args: Record<string, unknown>, ctx: ToolContext) => {
    if (ctx.person.role !== 'owner' || ctx.door !== 'mcp' || !ctx.consent) throw new ToolRefusal('forbidden')
    return [{ class: 'sensitive' as const, facts: { measure: 1, kind: 'payment_period' } }]
  },
}

/** Every part rechecks the delegation, grant, consent and approval in the
 * page's own database snapshot. A continuation is bound to the same session. */
export async function readPeriodForAgent(services: PencilServices, workspaceId: string, args: { selection: PeriodSelection; continuation?: string }, ctx: ToolContext) {
  const access = paymentAccess(ctx, periodTool, periodScope)
  const principal = JSON.stringify([await reportSession(ctx), ctx.agent.specialist])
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
