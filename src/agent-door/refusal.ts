import { ToolRefusal as DoorRefusal } from '../base/agent-door/index.ts'

/** The door sends an agent a refusal's fields, never its message. Carry the reason as a field so the agent can correct the call. */
export class ToolRefusal extends DoorRefusal {
  constructor(code: string, message?: string, fields: Record<string, unknown> = {}) {
    super(code, message, { ...(message && { message }), ...fields })
  }
}
