import type { TrendPeriod, TrendUnit } from './trendPeriods'
import type { TrendRevision } from './trends'

const programScoreTypes = ['nps', 'csat', 'ces'] as const
export type ProgramScoreType = typeof programScoreTypes[number]
export const isProgramScoreType = (value: string): value is ProgramScoreType => programScoreTypes.some(type => type === value)

export type ScorecardBucket = { answer: number; count: number }
export type ScoreStats = {
  answered: number
  score: number
  marginOfError: number | null
  distribution: Array<ScorecardBucket & { share: number }>
  shares: Array<{ label: string; percentage: number }>
}
export type ScorecardGroup = { key: string | null; label: string; stats: ScoreStats }
export type ScorecardReport = {
  type: ProgramScoreType
  zone: string
  cutoff: string
  threshold: number
  unit: TrendUnit
  periods: Array<TrendPeriod & {
    stats: ScoreStats | null
    responseRate: { invited: number; responded: number; percentage: number } | null
    revisions: TrendRevision[]
  }>
  breakdown: { groups: ScorecardGroup[]; hasSuppressedGroups: boolean } | null
}
export type ScorecardOptions = {
  zone: string
  questions: Array<{ id: string; prompt: string; type: ProgramScoreType; revisionId: string | null; revisionNumber: number | null }>
  hiddenFields: Array<{ id: string; name: string }>
}

export function summarizeScore(type: ProgramScoreType, buckets: ScorecardBucket[], threshold: number): ScoreStats | null {
  const counts = new Map(buckets.map(bucket => [bucket.answer, bucket.count]))
  const answered = buckets.reduce((total, bucket) => total + bucket.count, 0)
  if (answered < threshold) return null

  const scale = type === 'nps' ? { min: 0, max: 10 } : type === 'csat' ? { min: 1, max: 5 } : { min: 1, max: 7 }
  const distribution = Array.from({ length: scale.max - scale.min + 1 }, (_, index) => {
    const answer = index + scale.min
    const count = counts.get(answer) ?? 0
    return { answer, count, share: 100 * count / answered }
  })
  const shares = []
  let score: number
  let variance: number
  if (type === 'nps') {
    const promoterCount = (counts.get(9) ?? 0) + (counts.get(10) ?? 0)
    const passiveCount = (counts.get(7) ?? 0) + (counts.get(8) ?? 0)
    const detractorCount = answered - promoterCount - passiveCount
    const net = (promoterCount - detractorCount) / answered
    score = 100 * net
    // A single NPS answer contributes -100, 0 or +100, so the two shares are not independent.
    variance = 10_000 * ((promoterCount + detractorCount) / answered - net ** 2)
    shares.push({ label: 'Promoters', percentage: 100 * promoterCount / answered }, { label: 'Passives', percentage: 100 * passiveCount / answered }, { label: 'Detractors', percentage: 100 * detractorCount / answered })
  } else if (type === 'csat') {
    const satisfied = ((counts.get(4) ?? 0) + (counts.get(5) ?? 0)) / answered
    score = 100 * satisfied
    variance = 10_000 * satisfied * (1 - satisfied)
    shares.push({ label: 'Satisfied (4–5)', percentage: score })
  } else {
    score = buckets.reduce((total, bucket) => total + bucket.answer * bucket.count, 0) / answered
    variance = buckets.reduce((total, bucket) => total + (bucket.answer - score) ** 2 * bucket.count, 0) / Math.max(1, answered - 1)
  }
  const marginOfError = answered < 2 ? null : 1.96 * Math.sqrt(Math.max(0, variance) / answered)
  return { answered, score, marginOfError, distribution, shares }
}

export function breakdownRows(type: ProgramScoreType, buckets: Array<ScorecardBucket & { cohort: string | null }>, threshold: number) {
  const byKey = new Map<string | null, ScorecardBucket[]>()
  for (const row of buckets) {
    const group = byKey.get(row.cohort) ?? []
    group.push(row)
    byKey.set(row.cohort, group)
  }
  const groups: ScorecardGroup[] = []
  let withheldAnswers = 0
  for (const [key, group] of byKey) {
    const stats = summarizeScore(type, group, threshold)
    if (stats) groups.push({ key, label: key === null ? 'No value' : String(JSON.parse(key)), stats })
    else withheldAnswers += group.reduce((total, row) => total + row.count, 0)
  }
  // The weekly totals can be added up. Keep their difference from identifying a small group.
  if (withheldAnswers > 0 && withheldAnswers < threshold && groups.length) {
    groups.sort((a, b) => a.stats.answered - b.stats.answered)
    groups.shift()
  }
  groups.sort((a, b) => a.label.localeCompare(b.label))
  return { groups, hasSuppressedGroups: withheldAnswers > 0 }
}
