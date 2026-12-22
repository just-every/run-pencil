import type { ToolContext } from '../base/agent-door/index.ts'
import { ToolRefusal } from './refusal'

// Business issues a new consent ID on each manager token. A report cursor
// carries position only. The door admits and classifies every page afresh.
export async function reportSession(ctx: ToolContext) {
  const identity = ['agent-door', ctx.person.id, ctx.agent.id, ctx.clientId]
  if (ctx.clientId !== 'rer-business') return JSON.stringify([...identity, ctx.consent])
  const policy = await ctx.db.prepare(`SELECT json_extract(envelope,'$.business') AS business,
    json_extract(envelope,'$.seq') AS seq FROM agent_door_state WHERE id=1`)
    .first<{ business: string; seq: number }>()
  if (!ctx.consent || !policy?.business) throw new ToolRefusal('insufficient_scope')
  // An adoption change (including revocation) ends the cursor. Merely
  // refreshing the signed envelope leaves its sequence unchanged.
  return JSON.stringify([...identity, ctx.agent.specialist, policy.business, policy.seq])
}
