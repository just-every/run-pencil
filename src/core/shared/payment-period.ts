/** PAY-005 recorded money for one UTC day or month. Shared by the server, its
 * signed read and the native Payments view so the export matches the ledger. */
export type PeriodMode = 'test' | 'live'
/** Without a revisionId the selection covers every published revision of the form. */
export type PeriodSelection = { flowId: string; revisionId?: string; period: string; mode: PeriodMode }
export type MovementCategory = 'capture' | 'refund' | 'refund_reversal' | 'adjustment' | 'unattributed'
/** provider_event: the provider's own event time. recorded_at: when Pencil
 * recorded a correction. last_change: an upgraded historical row dated by the
 * payment's last state change, not by when money moved. */
export type MovementBasis = 'provider_event' | 'recorded_at' | 'last_change'
export type PeriodRow = {
  date: string; mode: PeriodMode | 'unknown'; currency: 'usd'; category: MovementCategory
  cents: number; basis: MovementBasis; orderBeforePeriod: boolean
}
type Tally = { count: number; cents: number }
export type PeriodSummary = {
  status: 'complete'; selection: PeriodSelection
  window: { start: string; end: string; timezone: 'UTC' }; observedAt: string
  basis: 'recorded_movements'; simulated: boolean; currency: 'usd'
  captures: Tally; refunds: Tally & { orderBeforePeriod: Tally }; refundReversals: Tally; adjustments: Tally
  recordedNetCents: number; unattributed: Tally; underReview: Tally; excludedMovements: number; lastChangeDated: number
  providerComparison: 'not_checked'
}
export type PeriodPage = { status: 'partial'; selection: PeriodSelection; window: PeriodSummary['window']; next: string }
  | PeriodSummary & { next: null }

export const periodPattern = /^\d{4}-\d{2}(?:-\d{2})?$/
export const periodRestart = 'This period changed or the continuation expired. Discard partial totals and read the selection again without a continuation.'

/** A whole UTC day or calendar month as [start, end). Undefined for anything else. */
export function periodWindow(period: string) {
  if (!periodPattern.test(period)) return undefined
  const month = period.length === 7
  const start = new Date(month ? period + '-01T00:00:00.000Z' : period + 'T00:00:00.000Z')
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, period.length) !== period) return undefined
  const end = new Date(start)
  if (month) end.setUTCMonth(end.getUTCMonth() + 1)
  else end.setUTCDate(end.getUTCDate() + 1)
  return { start: start.toISOString(), end: end.toISOString() }
}

export const movementCategoryLabels: Record<MovementCategory, string> = {
  capture: 'Captured payment', refund: 'Refund', refund_reversal: 'Refund reversed',
  adjustment: 'Unclassified adjustment', unattributed: 'Mode unknown',
}

const columns = ['date', 'mode', 'currency', 'category', 'cents', 'basis', 'orderBeforePeriod'] as const
const cell = (value: unknown) => '"' + String(value).replaceAll('"', '""') + '"'

/** The export carries only what the ledger shows: UTC date, mode, currency,
 * category, signed cents, timing basis and whether a refund's order predates
 * the period. A trailing status row states completeness and the selection. */
export function periodCsv(rows: PeriodRow[], summary: PeriodSummary) {
  const status = ['status', summary.status, summary.selection.period, summary.selection.mode,
    'recordedNetCents', summary.recordedNetCents, 'unattributed', summary.unattributed.count,
    'lastChangeDated', summary.lastChangeDated, 'providerComparison', summary.providerComparison]
  return [columns.join(','), ...rows.map(row => columns.map(key => cell(row[key])).join(',')), status.map(cell).join(',')].join('\r\n')
}
