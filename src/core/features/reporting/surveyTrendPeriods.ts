import { civilOpening, civilParts } from '../../shared/civilTime'
import { ValidationError } from '../../shared/errors'
import { calendarDate } from '../../shared/questionTypes'
import type { LedgerFilter } from './repository'
import type { TrendPeriod } from './trendPeriods'

export async function surveyTrendPeriods(input: {
  db: D1Database; workspaceId: string; flowId: string; from: string; to: string; zone: string; cutoff: string; filter: LedgerFilter
}): Promise<TrendPeriod[]> {
  const { db, workspaceId, flowId, from, to, zone, cutoff, filter } = input
  if (!calendarDate(from) || !calendarDate(to) || from >= to) throw new ValidationError('Choose valid start and exclusive end dates for trends.')
  const rows = await db.prepare(`SELECT o.id,o.collector_id AS collectorId,o.revision_id AS revisionId,o.due_at AS dueAt,
    o.launched_at AS launchedAt,s.name,s.zone FROM survey_occurrences o
    JOIN survey_schedules s ON s.id=o.schedule_id JOIN flows f ON f.id=s.flow_id
    WHERE f.id=? AND f.workspace_id=? AND o.state='launched' AND o.launched_at<=? AND o.due_at>=? AND o.due_at<?
    AND (? IS NULL OR o.collector_id=?) AND (? IS NULL OR o.revision_id=?)
    ORDER BY o.due_at,o.id LIMIT 401`).bind(flowId,workspaceId,cutoff,civilOpening(from,'00:00',zone),civilOpening(to,'00:00',zone),
      filter.collectorId ?? null,filter.collectorId ?? null,filter.revisionId ?? null,filter.revisionId ?? null)
    .all<{id: string; collectorId: string; revisionId: string; dueAt: string; launchedAt: string; name: string; zone: string}>()
  if (rows.results.length > 400) throw new ValidationError('Choose a trend range with at most 400 survey runs.')
  return rows.results.map(occurrence => {
    const { day, time } = civilParts(new Date(occurrence.dueAt), occurrence.zone)
    return {
      label: `${occurrence.name} · ${day} ${time}`,
      start: day, end: to, startAt: occurrence.launchedAt, endAt: cutoff, occurrence,
    }
  })
}
