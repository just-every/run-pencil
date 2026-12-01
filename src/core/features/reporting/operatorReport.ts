import { NotFoundError } from '../../shared/errors'
import { disclosureThreshold } from '../analysis/disclosure'
import { sharedReport } from './sharedReport'

export async function reportCatalog(db: D1Database, workspaceId: string) {
  return (await db.prepare(`SELECT f.id, r.title, f.status FROM flows f JOIN flow_revisions r ON r.flow_id = f.id
    WHERE f.workspace_id = ? AND r.state = 'published' AND r.is_current = 1
    ORDER BY r.title COLLATE NOCASE, f.id`).bind(workspaceId).all<{ id: string; title: string; status: 'open' | 'closed' | 'archived' }>()).results
}

export async function operatorReport(db: D1Database, workspaceId: string, flowId: string, requestedRevision?: string) {
  const revisions = (await db.prepare(`SELECT r.id, r.number, r.title, r.is_current AS isCurrent
    FROM flow_revisions r JOIN flows f ON f.id = r.flow_id
    WHERE f.id = ? AND f.workspace_id = ? AND r.state = 'published' ORDER BY r.number DESC`)
    .bind(flowId, workspaceId).all<{ id: string; number: number; title: string; isCurrent: number }>()).results
  const revision = requestedRevision ? revisions.find(item => item.id === requestedRevision) : revisions.find(item => item.isCurrent) ?? revisions[0]
  if (!revision) throw new NotFoundError('This flow has no matching published revision.')

  const cutoff = new Date().toISOString()
  const threshold = await disclosureThreshold(db, workspaceId)
  const report = await sharedReport(db, {
    id: flowId, name: revision.title, workspaceId, flowId, revisionId: revision.id, cutoff, threshold,
    definition: { name: revision.title, revisionId: revision.id, filter: {}, cohorts: [], crosstabs: [], charts: [] },
    savedBy: { id: null, name: '' }, createdAt: cutoff,
  })
  return { report, revisionId: revision.id, revisions: revisions.map(({ id, number }) => ({ id, number })) }
}

export type OperatorReport = Awaited<ReturnType<typeof operatorReport>>
