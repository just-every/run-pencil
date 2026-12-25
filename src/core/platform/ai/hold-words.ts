/** What holds Pencil's own AI: Pause at /agents, a pause its Business signed, or a Stop that also disconnected the Business. */
export type HoldReason = 'here' | 'business' | 'disconnected'

const until: Record<HoldReason, string> = {
  here: 'agents are resumed on the Agents page',
  business: 'agents are resumed in your Business',
  disconnected: 'the owner chooses “Use AI again” on the Analysis page, because your Business was stopped and disconnected from this Pencil',
}
/** The one sentence a person reads wherever the AI stands still. */
export const holdSentence = (reasons: readonly HoldReason[]) => `Pencil’s own AI is on hold until ${reasons.map(reason => until[reason]).join(' and ')}.`
