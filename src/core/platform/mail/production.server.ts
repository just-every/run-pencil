import { createMailSender, createOwnerRelaySender } from '../../../base/mail/index.mjs'
import type { MailSender } from '../../../base/operator-auth/index.mjs'
import type { MailConfiguration } from './index'

/** With mail off every send is refused at once, so each flow records why nothing was delivered. */
const mailOff: MailSender = { send: async () => ({ status: 'rejected', provider: 'none', providerMessageId: null, code: 'mail_off' }) }

export function productionMailSender(configuration: Exclude<MailConfiguration, { kind: 'local-development' }>): MailSender {
  if (configuration.kind === 'none') return mailOff
  if (configuration.kind !== 'rer') return createMailSender({ provider: configuration.kind, mode: 'production', apiKey: configuration.apiKey })
  // An owner-only relay refuses any other recipient before a request,
  // and each flow records that refusal as it records any rejected send.
  const sender: MailSender = configuration.owner === null
    ? createMailSender({ provider: 'rer', mode: 'production', apiKey: configuration.apiKey, relayUrl: configuration.relayUrl })
    : createOwnerRelaySender({ ownerEmail: configuration.owner, relayUrl: configuration.relayUrl, apiKey: configuration.apiKey })
  // Pencil's private queue claims stay local. Base validates and serializes
  // Auto-Submitted and unsubscribe headers supported by the Managed relay.
  return { send(message) {
    const headers = Object.fromEntries(Object.entries(message.headers ?? {}).filter(([name]) =>
      !/^X-Pencil-(?:Notification-(?:Attempt|Claim)|Digest-(?:Attempt|Claim|Count))$/i.test(name)))
    return sender.send({ ...message, headers })
  } }
}
