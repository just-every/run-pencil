import type { PeriodCharge, PeriodRefund, stripeClient } from './stripe'

const pages = 20
const invalid = () => { throw new Error('Incomplete Stripe period') }
const id = (value: unknown): value is string => typeof value === 'string' && /^\S{1,255}$/.test(value)

// Keep only evidence used in this comparison. A complete second traversal
// checks for drift when a list crosses a page boundary.
export async function stripePeriod(stripe: ReturnType<typeof stripeClient>, from: number, end: number,
  live: boolean, check: () => Promise<void>, captures: Set<string>) {
  let paged = false
  async function list(kind: 'charges' | 'refunds', start: number, until: number) {
    const rows: PeriodRefund[] = [], seen = new Set<string>()
    for (let page = 0; page < pages; page++) {
      await check()
      const result = await stripe.periodPage(kind, start, until, rows.at(-1)?.id ?? '')
      if (!Array.isArray(result.data) || result.data.length > 100 || typeof result.has_more !== 'boolean'
        || (!result.data.length && (page || result.has_more))) return invalid()
      for (const row of result.data as PeriodCharge[]) {
        if (!row || !id(row.id) || seen.has(row.id) || !Number.isSafeInteger(row.created) || row.created < start
          || row.created >= until || row.created > (rows.at(-1)?.created ?? until)
          || (row.livemode !== undefined && row.livemode !== live) || !Number.isSafeInteger(row.amount) || row.amount <= 0
          || typeof row.currency !== 'string' || !/^[a-z]{3}$/.test(row.currency)
          || !(row.payment_intent === null || id(row.payment_intent))) return invalid()
        seen.add(row.id)
        const { id: reference, created, amount, currency, status, payment_intent } = row
        const common = { id: reference, created, amount, currency, status, payment_intent }
        if (kind === 'charges') {
          const { paid, captured, amount_captured } = row
          if (row.livemode !== live || typeof paid !== 'boolean' || typeof captured !== 'boolean'
            || !Number.isSafeInteger(amount_captured) || amount_captured < 0 || amount_captured > amount
            || !['succeeded', 'pending', 'failed'].includes(status) || (status === 'succeeded' && !paid)) return invalid()
          const charge: PeriodCharge = { ...common, paid, captured, amount_captured }
          rows.push(charge)
        } else {
          if (!['succeeded', 'pending', 'requires_action', 'failed', 'canceled'].includes(status)) return invalid()
          rows.push(common)
        }
      }
      if (!result.has_more) return rows
      paged = true
    }
    return invalid()
  }
  async function read() {
    const charges = await list('charges', from, end) as PeriodCharge[]
    const refunds = await list('refunds', from, end)
    // Yesterday never consumes a place in today's list or contributes
    // to either total. Only fetch it for a missing capture.
    const missing = new Set(captures)
    for (const row of charges) if (row.payment_intent && row.paid) missing.delete(row.payment_intent)
    const earlier = missing.size ? await list('charges', from - 86400, from) as PeriodCharge[] : []
    return { charges, refunds, earlier, missing }
  }
  const first = await read()
  if (paged && JSON.stringify(first) !== JSON.stringify(await read())) return invalid()
  const { charges, refunds, earlier, missing } = first
  const seen = new Set(charges.map(row => row.id))
  for (const row of earlier) {
    if (seen.has(row.id)) return invalid()
    if (row.payment_intent && missing.has(row.payment_intent)) charges.push(row)
  }
  return { charges, refunds }
}
