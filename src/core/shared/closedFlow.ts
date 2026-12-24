import { formSettings } from './hiddenFields'
import type { ClosedFlow } from './errors'

/** PAY-001: places are left, and somebody is paying for each of them. Never "full": an unfinished payment frees its place. */
export function heldFlowFor(flow: { title: string; slug: string }, held: { places: number; minutes: number | null }): ClosedFlow {
  const one = held.places === 1
  const message = held.minutes === null
    ? `${one ? 'A payment for the last place is' : `Payments for the last ${held.places} places are`} being confirmed. Try again later.`
    : `${one ? 'Someone is paying for the last place right now. If they do not finish, the place is free again.' : `People are paying for the last ${held.places} places right now. A place they do not pay for is free again.`} Try again in ${held.minutes} ${held.minutes === 1 ? 'minute' : 'minutes'}.`
  return { title: flow.title, slug: flow.slug, message, held }
}

/** The closed page's data for a revision (LANG-002): the published response-limit message when the target closed it, else the published closed message; none when the form left them empty. */
export function closedFlowFor(revision: { title: string; formSettingsJson: string; admissionCloseReason?: string | null }, slug: string): ClosedFlow {
  const text = formSettings(revision.formSettingsJson).text
  const message = text?.[revision.admissionCloseReason === 'target' ? 'limitMessage' : 'closedMessage']?.trim()
  return { title: revision.title, slug, ...(message ? { message } : {}) }
}
