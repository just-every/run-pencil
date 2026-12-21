import type { HistoryQuery } from './history'
import { NotFoundError, ValidationError } from '../../shared/errors'
import { ReportingRepository, type LedgerFilter, type TestPage } from './repository'
export class ReportingService {
  constructor(private readonly repository: ReportingRepository) {}
  async requireFlow(workspaceId: string, flowId: string) {
    const flow = await this.repository.flow(workspaceId, flowId)
    if (!flow) throw new NotFoundError('This flow is not available in your workspace.')
    return flow
  }
  async ledger(workspaceId: string, flowId: string, filter: LedgerFilter) {
    const flow = await this.requireFlow(workspaceId, flowId)
    const cutoff = new Date().toISOString()
    return { flow, cutoff, filter, revisions: await this.repository.revisions(flowId), ...await this.repository.ledger(workspaceId, flowId, filter, cutoff) }
  }
  async questions(workspaceId: string, flowId: string, revisionId?: string, { includeNativeToday, ...filter }: LedgerFilter & { includeNativeToday?: boolean } = {}) {
    await this.requireFlow(workspaceId, flowId)
    if (revisionId && filter.revisionId && revisionId !== filter.revisionId) throw new ValidationError('Choose the same published revision in the report and its filter.')
    const selectedRevision = revisionId ?? filter.revisionId
    const revisions = await this.repository.revisions(flowId)
    if (selectedRevision && !revisions.some((revision) => revision.id === selectedRevision)) throw new NotFoundError('This published revision is not part of the selected flow.')
    const cutoff = new Date().toISOString()
    const selected = revisions.filter(revision => !selectedRevision || revision.id === selectedRevision)
    const reports = await Promise.all(selected.map(revision => this.repository.questionReport(revision.id, filter, cutoff, includeNativeToday)))
    return reports.flat()
  }
  history(workspaceId: string, flowId: string, query: HistoryQuery) {
    return this.repository.history(workspaceId, flowId, query)
  }
  paymentOutcomes(workspaceId: string, flowId: string, revisionId: string) {
    return this.repository.paymentOutcomes(workspaceId, flowId, revisionId)
  }
  async testResponses(workspaceId: string, flowId: string, revisionId?: string, page?: TestPage) {
    return this.repository.testResponses(workspaceId, flowId, revisionId, page)
  }
  async compareRevisions(workspaceId: string, flowId: string, offset = 0) {
    const flow = await this.requireFlow(workspaceId, flowId)
    return { flow, ...await this.repository.revisionComparison(workspaceId, flowId, offset) }
  }
}
