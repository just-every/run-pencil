import { withMoneyDisplay } from '../base/agent-door/page-words.ts'
import type { ToolDefinition } from '../base/agent-door/types.ts'
import { formatUsd } from '../core/shared/payments'

/** These tools have always recorded dollars, rounded up for the policy and exact in the summary. Without this the approver reads "unit unknown". */
export const wholeDollars = (tool: ToolDefinition): ToolDefinition => withMoneyDisplay(tool, { money: { USD: 'major' }, summary: { USD: 'major' } })

/** Company limits are whole dollars. Round up so no amount slips under one. */
export const limitDollars = (cents: number) => Math.ceil(cents / 100)
/** The approver reads both amounts, so say which one is the money. */
export const limitNote = (cents: number) => cents % 100 ? [`The amount is ${formatUsd(cents)}. Your company’s limits count whole dollars, so there it counts as ${formatUsd(limitDollars(cents) * 100)}.`] : []
