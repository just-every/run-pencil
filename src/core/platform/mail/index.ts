export type MailConfiguration =
  | { readonly kind: 'local-development' }
  // Mail off (MAIL_PROVIDER=none, rer's mail-off deploy): nothing is sent; the owner signs in with `rer signin`.
  | { readonly kind: 'none'; readonly from: string }
  | { readonly kind: 'resend' | 'sendgrid'; readonly apiKey: string; readonly from: string }
  // owner: an owner-only relay (MAIL_RECIPIENTS=owner) sends to this address alone; null is the Managed hosting relay.
  | { readonly kind: 'rer'; readonly apiKey: string; readonly from: string; readonly relayUrl: string; readonly owner: string | null }

/** Why a respondent gets no email from this installation, or null when mail can reach one. */
export function respondentMailProblem(mail: MailConfiguration) {
  if (mail.kind === 'local-development') return 'Local development keeps mail in its own outbox. Nothing is sent.'
  if (mail.kind === 'none') return 'Mail is off on this installation. Respondents get no email.'
  return mailReachesRespondents(mail) ? null : 'This installation may email only its owner. Respondents get no email until a sender that writes to anyone is set up. See docs/guide/hosting.md.'
}

/** True when this installation can email a respondent: mail is on and not an owner-only relay. */
export function mailReachesRespondents(mail: MailConfiguration) {
  return mail.kind !== 'none' && !(mail.kind === 'rer' && mail.owner)
}
