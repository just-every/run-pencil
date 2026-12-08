export type MailConfiguration =
  | { readonly kind: 'local-development' }
  // Mail off (MAIL_PROVIDER=none, rer's mail-off deploy): nothing is sent; the owner signs in with `rer signin`.
  | { readonly kind: 'none'; readonly from: string }
  | { readonly kind: 'resend' | 'sendgrid'; readonly apiKey: string; readonly from: string }
  // owner: an owner-only relay (MAIL_RECIPIENTS=owner) sends to this address alone; null is the Managed hosting relay.
  | { readonly kind: 'rer'; readonly apiKey: string; readonly from: string; readonly relayUrl: string; readonly owner: string | null }

/** True when this installation can email a respondent: mail is on and not an owner-only relay. */
export function mailReachesRespondents(mail: MailConfiguration) {
  return mail.kind !== 'none' && !(mail.kind === 'rer' && mail.owner)
}
