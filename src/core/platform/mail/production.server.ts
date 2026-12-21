import { createMailSender, createOwnerRelaySender, type MailDependencies } from '../../../base/mail/index.mjs'
import type { MailSender, MailMessage } from '../../../base/operator-auth/index.mjs'
import type { MailConfiguration } from './index'

type ProductionMail = Exclude<MailConfiguration, { kind: 'local-development' } | { kind: 'none' }>

export function productionMailSender(configuration: ProductionMail, dependencies: MailDependencies = {}): MailSender {
  if (configuration.kind !== 'rer') return createMailSender({ provider: configuration.kind, mode: 'production', apiKey: configuration.apiKey }, dependencies)
  // An owner-only relay refuses any other recipient before a request,
  // and each flow records that refusal as it records any rejected send.
  const sender: MailSender = configuration.owner === null
    ? createMailSender({ provider: 'rer', mode: 'production', apiKey: configuration.apiKey, relayUrl: configuration.relayUrl }, dependencies)
    : createOwnerRelaySender({ ownerEmail: configuration.owner, relayUrl: configuration.relayUrl, apiKey: configuration.apiKey }, dependencies)
  // Pencil's private queue claims stay local. Base validates and serializes
  // Auto-Submitted and unsubscribe headers supported by the Managed relay.
  return { send(message) {
    const headers = Object.fromEntries(Object.entries(message.headers ?? {}).filter(([name]) =>
      !/^X-Pencil-(?:Notification-(?:Attempt|Claim)|Digest-(?:Attempt|Claim|Count))$/i.test(name)))
    return sender.send({ ...message, headers })
  } }
}

// Retry-After is either delay-seconds or an HTTP date. Without guidance
// wait a minute. An unreadable or overflowing deadline grants no retry.
function retryTime(header: string | null) {
  const now = Date.now()
  const value = header?.trim() ?? '60'
  if (/^\d+$/.test(value)) {
    const at = new Date(now + Number(value) * 1000)
    return at.getUTCFullYear() <= 9999 ? at.toISOString() : null
  }
  const at = new Date(value)
  if (!Number.isFinite(at.getTime()) || at.toUTCString() !== value || at.getUTCFullYear() > 9999) return null
  return new Date(Math.max(now, at.getTime())).toISOString()
}

// Base classifies the result. Observe just this submission's backoff at
// its fetch boundary, without sharing response state across concurrent mail.
export function reminderSender(configuration: MailConfiguration) {
  return { async send(message: MailMessage) {
    if (configuration.kind === 'none' || configuration.kind === 'local-development') throw new Error('Reminder mail unavailable')
    let retryAt: string | null = null
    const sender = productionMailSender(configuration, {
      fetch: async (input, init) => {
        const response = await fetch(input, init)
        if (response.status === 429) retryAt = retryTime(response.headers.get('Retry-After'))
        return response
      },
    })
    const result = await sender.send(message)
    return { status: result.status, retryAt: result.status === 'rate_limited' ? retryAt : null }
  } }
}
