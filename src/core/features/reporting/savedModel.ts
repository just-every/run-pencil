import type { LedgerFilter } from './repository'
import type { Crosstab } from './crosstab'

export type SavedViewDefinition = {
  name: string
  revisionId: string
  filter: LedgerFilter
  cohorts: Array<{ id: string; name: string; filter: LedgerFilter }>
  crosstabs: Array<{ id: string; rows: string; columns: string }>
  charts: string[]
}
export type SavedView = {
  id: string; name: string; flowId: string; revisionId: string; cutoff: string; threshold: number
  savedBy: { id: string | null; name: string }; createdAt: string; definition: SavedViewDefinition
}
export type SharedQuestion = {
  id: string; prompt: string; questionType: string; answered: number; unanswered: number
  multipleSelect: boolean; distribution: Array<{ label: string; count: number }>
  note?: string
}
export type SharedCrosstabDimension = Omit<Crosstab['rowDimension'], 'kind'> & { kind: Crosstab['rowDimension']['kind'] | 'code' }
export type SharedCrosstabTable = Omit<Crosstab, 'rowDimension' | 'columnDimension'> & { rowDimension: SharedCrosstabDimension; columnDimension: SharedCrosstabDimension }
export type SharedCrosstab = { id: string } & (
  { withheld: true; reason: string } | { withheld: false; table: SharedCrosstabTable }
)
export type SharedCohort = {
  id: string; name: string; filters: string[]; responseCount: number; breakdownWithheld: boolean; reason?: string
  questions: SharedQuestion[]; crosstabs: SharedCrosstab[]
}
export type SharedReport = {
  name: string; cutoff: string; threshold: number; policy: 'analysis.disclosure.v1'
  protectionNotice: string; allCharts: boolean; charts: string[]; cohorts: SharedCohort[]
}
export function sharedChartId(question: SharedQuestion) {
  const matrixRow = /^matrix:([^:]+):[^:]+$/.exec(question.id)
  return question.questionType === 'matrix' && matrixRow ? matrixRow[1] : question.id
}

export function showsSharedChart(report: SharedReport, question: SharedQuestion) {
  return report.allCharts || report.charts.includes(sharedChartId(question))
}
export type SavedViewDetail = { view: SavedView; report: SharedReport }
export type SavedReportShare = {
  id: string; viewId: string; passwordRequired: boolean; expiresAt: string | null
  revokedAt: string | null; createdAt: string
}
export type SavedDashboard = {
  id: string; name: string; scope: 'form' | 'program'; flowId: string | null
  viewIds: string[]; savedBy: { id: string | null; name: string }; createdAt: string; updatedAt: string
}

export type ReportCadence = 'weekly' | 'monthly'
export type ReportDeliveryStatus = 'sending' | 'sent' | 'failed' | 'unknown' | 'cancelled'
export type ReportScheduleSettings = {
  unavailableReason: string | null
  ownerOnly: boolean
  operators: Array<{ id: string; displayName: string; email: string }>
  schedule: {
    cadence: ReportCadence
    enabled: boolean
    nextDueDate: string
    timeZone: string
    recipients: Array<{ operatorId: string; lastDueDate: string | null; lastStatus: ReportDeliveryStatus | null }>
  } | null
}
