import { JSDOM } from 'jsdom'

/** RESP-005: what a respondent reads before opening "How your answers are used". */
export function privacyLine(html: string) {
  const note = new JSDOM(html).window.document.querySelector('aside.respondent-privacy')!
  note.querySelector('details')!.remove()
  return note.textContent!
}
