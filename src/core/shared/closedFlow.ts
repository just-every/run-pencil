import { spanishRespondentText } from './respondentText'
import { formSettings } from './hiddenFields'
import type { ClosedFlow } from './errors'

/** The closed page's data for a revision (LANG-002): the published response-limit message when the target closed it, else the published closed message; none when the form left them empty. */
export function closedFlowFor(revision: { title: string; formSettingsJson: string; admissionCloseReason?: string | null }, slug: string): ClosedFlow {
  const settings = formSettings(revision.formSettingsJson)
  const key = revision.admissionCloseReason === 'target' ? 'limitMessage' : 'closedMessage'
  const message = settings.text?.[key]?.trim()
  const spanishMessage = settings.spanish && (settings.spanish[JSON.stringify(['form', key])] ?? spanishRespondentText[key])
  return { title: revision.title, slug, ...(message ? { message } : {}), ...(spanishMessage ? { spanishMessage } : {}) }
}
