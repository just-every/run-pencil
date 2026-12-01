// @ts-expect-error Base publishes JavaScript without TypeScript declarations.
import { createMailSender, createOwnerRelaySender } from '../../../base/mail/index.mjs'
import type { MailSender } from '../../../base/operator-auth/index.mjs'
import type { MailConfiguration } from './index'

export function productionMailSender(configuration: Exclude<MailConfiguration, { kind: 'local-development' } | { kind: 'none' }>): MailSender {
  // A Business relay mails its owner alone: Base refuses any other recipient before a request,
  // and each flow records that refusal as it records any rejected send.
  const sender: MailSender = configuration.kind === 'rer' && configuration.owner !== null
    ? createOwnerRelaySender({ ownerEmail: configuration.owner, relayUrl: configuration.relayUrl, apiKey: configuration.apiKey })
    : createMailSender({ provider: configuration.kind, mode: 'production', apiKey: configuration.apiKey,
      ...(configuration.kind === 'rer' ? { relayUrl: configuration.relayUrl } : {}) })
  // The response email test outbox's claim never leaves Pencil.
  return { send(message) {
    const headers = Object.fromEntries(Object.entries(message.headers ?? {}).filter(([name]) =>
      !/^X-Pencil-Response-Email-Claim$/i.test(name) &&
      (configuration.kind !== 'rer' || !/^X-Pencil-(?:Notification-(?:Attempt|Claim)|Digest-(?:Attempt|Claim|Count))$/i.test(name))))
    return sender.send({ ...message, headers })
  } }
}
