import { answerFor, ToolRefusal as DoorRefusal } from '../base/agent-door/index.ts'

/** A refusal whose reason an agent can act on: it travels as a field as well. Without one, the door's own words for the code apply. */
export class ToolRefusal extends DoorRefusal {
  constructor(code: string, message?: string, fields: Record<string, unknown> = {}) {
    super(code, message ?? answerFor(code, fields)?.message ?? '', { ...(message && { message }), ...fields })
  }
}
