import manifest from '../../../../seed.json' with { type: 'json' }

const minimumFillMilliseconds = manifest.limits.abuse.minimumSecondsFromFormLoadToSubmit * 1000

export function responseAbuseReason(honeypot: string | undefined, elapsed: number) {
  if (honeypot?.trim()) return 'honeypot'
  return elapsed < minimumFillMilliseconds ? 'minimum-fill-time' : null
}
