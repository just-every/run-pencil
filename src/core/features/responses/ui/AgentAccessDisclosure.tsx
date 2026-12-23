import type { PublicFlow } from '../../../app/api'

/** RESP-005: what company agents may read and do, naming only what this form and this person can meet. */
export function AgentAccessDisclosure({ flow, invited, verified, savable, remindable }: { flow: Pick<PublicFlow, 'steps'>; invited: boolean; verified: boolean; savable: boolean; remindable: boolean }) {
  const payment = flow.steps.some(step => step.kind === 'payment')
  const asksPermission = flow.steps.some(step => step.questionType === 'consent' && step.questionSettings?.purpose === 'feedback_follow_up')
  const addresses = [
    flow.steps.some(step => step.questionType === 'email') && 'the email address you type in an email question',
    invited && asksPermission && 'your invited address if you give that permission',
    verified && asksPermission && 'your verified address if you give that permission',
  ].filter(Boolean)
  return <span data-disclosure="agent-access">
    A company agent with ordinary form access can read written answers released to Results, including personal details you type{payment ? ', even if you never pay or get a refund' : ''}. The team can separately authorize an agent to read selected answers together for released submissions made here, excluding marked tests.
    {payment ? ' This applies when there is no payment record or the payment is currently paid, including in test mode. A partial or full refund excludes that response from this separate view.' : null}
    {invited ? ' For email invitations, an authorized agent can check delivery and match a submitted response to the invitation. Forwarding your link lets someone else respond in your place. The agent can request a follow-up email only if you respond to an email invitation and give permission.' : null}
    {addresses.length ? ` The team can also authorize an agent to read ${addresses.join(', or ')}, to answer your request through its support desk.${flow.steps.some(step => step.questionType === 'email') ? ` It can authorize an agent to read your answers${payment ? ', whether you paid' : ''} and the address you type together, to arrange what you signed up for in its other tools.` : ''} The agent reads no address if you ${asksPermission ? 'leave a follow-up permission question unaccepted or ' : ''}have opted out.` : null}
    {savable ? ' Private resume saves stay private.' : null}
    {remindable && (savable || payment) ? ` With an email invitation you may separately request one reminder for an unfinished ${[savable && 'save', payment && 'checkout'].filter(Boolean).join(' or ')}. The agent sees the request and its status. Reopen the invitation to cancel.` : null}
  </span>
}
