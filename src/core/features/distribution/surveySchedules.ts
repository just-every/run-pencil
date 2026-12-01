import { ulid } from 'ulid'
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors'
import { civilOpening } from '../../shared/civilTime'
import { nextSurveyOccurrence, type SurveyScheduleInput } from './recurrence'

export type SurveyIdentity = { workspaceId: string; flowId: string; operatorId: string }
type Schedule = Omit<SurveyScheduleInput, 'segmentId' | 'cron'> & {
  id: string; zone: string; cron: string | null; segmentId: string | null; stoppedAt: string | null; armed: number
}
export type SurveyOccurrence = Schedule & {
  occurrenceId: string; dueAt: string; state: 'scheduled' | 'launching' | 'launched' | 'skipped' | 'failed'
  workspaceId: string; flowId: string; operatorId: string | null; flowTitle: string;
  revisionId: string | null; collectorId: string | null
}
const scheduleFields = `s.id,s.name,s.zone,s.cadence,s.first_local AS firstLocal,s.cron,s.channel,s.segment_id AS segmentId,
  s.stopped_at AS stoppedAt,s.armed`
const occurrenceFields = `o.id AS occurrenceId,o.due_at AS dueAt,o.state,o.revision_id AS revisionId,o.collector_id AS collectorId`
export const scheduledSurveyRows = `SELECT ${scheduleFields},${occurrenceFields},s.operator_id AS operatorId,
  f.workspace_id AS workspaceId,f.id AS flowId,f.title AS flowTitle,
  o.notice_attempts AS noticeAttempts,o.notice_first_attempt_at AS firstAttempt,
  w.time_zone AS timeZone,w.sending_window_start AS sendingWindowStart,w.sending_window_end AS sendingWindowEnd
  FROM survey_occurrences o JOIN survey_schedules s ON s.id=o.schedule_id
  JOIN flows f ON f.id=s.flow_id JOIN workspaces w ON w.id=f.workspace_id`
const advanceNoticeMs = 24 * 60 * 60_000

export class SurveySchedules {
  constructor(private readonly db: D1Database) {}

  private async flow(workspaceId: string, flowId: string) {
    const flow = await this.db.prepare(`SELECT f.slug,w.time_zone AS zone,f.status FROM flows f JOIN workspaces w ON w.id=f.workspace_id
      WHERE f.id=? AND f.workspace_id=?`).bind(flowId, workspaceId).first<{ slug: string; zone: string; status: string }>()
    if (!flow) throw new NotFoundError('This flow is not in your workspace.')
    return flow
  }

  async list(workspaceId: string, flowId: string) {
    const flow = await this.flow(workspaceId, flowId)
    const [schedules, occurrences] = await this.db.batch([
      this.db.prepare(`SELECT ${scheduleFields} FROM survey_schedules s WHERE s.flow_id=?
        ORDER BY (s.armed=1 AND s.stopped_at IS NULL) DESC,s.created_at DESC,s.id DESC LIMIT 100`).bind(flowId),
      this.db.prepare(`SELECT ${occurrenceFields},o.schedule_id AS scheduleId,o.launched_at AS launchedAt,o.notice_state AS noticeState,
        o.reason,o.notice_reason AS noticeReason,v.number AS revisionNumber,
        CASE WHEN s.channel='public' AND o.state='launched' THEN c.public_key END AS publicKey
        FROM survey_occurrences o JOIN survey_schedules s ON s.id=o.schedule_id
        LEFT JOIN collectors c ON c.id=o.collector_id LEFT JOIN flow_revisions v ON v.id=o.revision_id
        WHERE s.flow_id=? ORDER BY (o.state IN ('scheduled','launching')) DESC,o.due_at DESC,o.id LIMIT 200`).bind(flowId),
    ])
    return {
      zone: flow.zone,
      schedules: schedules.results as Schedule[],
      occurrences: (occurrences.results as Array<Pick<SurveyOccurrence,'occurrenceId'|'dueAt'|'state'|'revisionId'|'collectorId'> & {
        scheduleId: string; launchedAt: string | null; noticeState: string; reason: string | null;
        noticeReason: string | null; revisionNumber: number | null; publicKey: string | null
      }>).map(({ publicKey, ...row }) => ({
        ...row, publicPath: publicKey ? `/f/${encodeURIComponent(flow.slug)}?collector=${publicKey}` : null,
      })),
    }
  }

  async create(identity: SurveyIdentity, input: SurveyScheduleInput, now = new Date().toISOString()) {
    const flow = await this.flow(identity.workspaceId, identity.flowId)
    if (flow.status !== 'open' && flow.status !== 'closed') throw new ValidationError('Publish the flow before scheduling a survey.')
    const earliest = civilOpening(input.firstLocal.slice(0, 10), input.firstLocal.slice(11), flow.zone)
    if (earliest <= now) throw new ValidationError('Choose a start time in the future in the workspace time zone.')
    const dueAt = nextSurveyOccurrence({ ...input, zone: flow.zone }, now)
    if (Date.parse(dueAt) <= Date.parse(now) + 60_000)
      throw new ValidationError('Choose a first occurrence more than one minute away so Pencil can send advance notice.')
    const id = ulid(), segment = input.channel === 'email' ? input.segmentId : null
    const occurrenceId = ulid()
    const [saved] = await this.db.batch([
      this.db.prepare(`INSERT INTO survey_schedules(id,flow_id,operator_id,name,zone,cadence,first_local,cron,channel,segment_id,created_at)
        SELECT ?,f.id,?,?,?,?,?,?,?,?,? FROM flows f WHERE f.id=? AND f.workspace_id=? AND f.status IN ('open','closed')
        AND EXISTS(SELECT 1 FROM operators WHERE id=? AND workspace_id=f.workspace_id)
        AND (? IS NULL OR EXISTS(SELECT 1 FROM distribution_segments WHERE id=? AND workspace_id=f.workspace_id))
        AND (SELECT count(*) FROM survey_schedules WHERE flow_id=f.id AND armed=1 AND stopped_at IS NULL)<10`)
        .bind(id, identity.operatorId, input.name, flow.zone, input.cadence, input.firstLocal, input.cron ?? null, input.channel, segment, now,
          identity.flowId, identity.workspaceId, identity.operatorId, segment, segment),
      this.insertOccurrence(id, occurrenceId, dueAt),
      this.audit(identity, 'survey.scheduled', id, now, 'EXISTS(SELECT 1 FROM survey_schedules WHERE id=?)', id),
    ])
    if (!saved.meta.changes) {
      if (segment && !await this.db.prepare('SELECT 1 FROM distribution_segments WHERE id=? AND workspace_id=?').bind(segment, identity.workspaceId).first())
        throw new NotFoundError('This segment is not in your workspace.')
      throw new ConflictError('Could not schedule the survey. A published flow can have up to 10 active schedules.')
    }
    return { id, occurrenceId, dueAt, zone: flow.zone }
  }

  async skip(identity: SurveyIdentity, occurrenceId: string, now = new Date().toISOString()) {
    const row = await this.db.prepare(`${scheduledSurveyRows} WHERE o.id=? AND f.id=? AND f.workspace_id=?`)
      .bind(occurrenceId, identity.flowId, identity.workspaceId).first<SurveyOccurrence>()
    if (!row) throw new NotFoundError('This occurrence is not in your workspace.')
    if (!await this.finish(row, 'skipped', now, null, identity.operatorId))
      throw new ConflictError('Only the upcoming occurrence of an active schedule can be skipped.')
  }

  async stop(identity: SurveyIdentity, id: string, now = new Date().toISOString()) {
    const commandId = ulid()
    const changed = 'EXISTS(SELECT 1 FROM audit_entries WHERE id=?)'
    const [result] = await this.db.batch([
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
        SELECT ?,f.workspace_id,'survey.stopped',?,'survey-schedule',s.id,'{}',? FROM survey_schedules s
        JOIN flows f ON f.id=s.flow_id WHERE s.id=? AND f.id=? AND f.workspace_id=? AND s.stopped_at IS NULL`)
        .bind(commandId,identity.operatorId,now,id,identity.flowId,identity.workspaceId),
      this.db.prepare(`UPDATE survey_schedules SET stopped_at=? WHERE id=? AND ${changed}`).bind(now,id,commandId),
      this.db.prepare(`UPDATE survey_occurrences SET state='skipped',
        notice_state=CASE WHEN notice_state='pending' THEN 'cancelled' ELSE notice_state END,reason='Schedule stopped.'
        WHERE schedule_id=? AND state='scheduled' AND ${changed}`).bind(id,commandId),
    ])
    if (!result.meta.changes) throw new NotFoundError('This schedule is unavailable or already stopped.')
  }

  async finish(row: SurveyOccurrence, state: 'launched' | 'failed' | 'skipped', now: string, reason: string | null, operatorId = row.operatorId) {
    const from = state === 'skipped' ? 'scheduled' : 'launching'
    const dueAt = nextSurveyOccurrence(row, now > row.dueAt ? now : row.dueAt)
    const nextId = ulid(), transitionId = ulid()
    // The audit insert gates both statements in the same D1 transaction.
    const changed = 'EXISTS(SELECT 1 FROM audit_entries WHERE id=?)'
    const [transition] = await this.db.batch([
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
        SELECT ?,?,?,(SELECT id FROM operators WHERE id=? AND workspace_id=?),'survey-occurrence',o.id,'{}',?
        FROM survey_occurrences o JOIN survey_schedules s ON s.id=o.schedule_id WHERE o.id=? AND o.state=?
        AND s.armed=1 AND (?<>'skipped' OR s.stopped_at IS NULL)`)
        .bind(transitionId,row.workspaceId,`survey.${state}`,operatorId,row.workspaceId,now,row.occurrenceId,from,state),
      this.db.prepare(`UPDATE survey_occurrences SET state=?,reason=?,notice_state=CASE WHEN notice_state='pending'
        THEN CASE WHEN ?='skipped' THEN 'cancelled' ELSE 'failed' END ELSE notice_state END,
        notice_reason=CASE WHEN notice_state='pending' AND ?<>'skipped' THEN 'The occurrence reached its start before a notice could be sent.'
        ELSE notice_reason END WHERE id=? AND ${changed}`).bind(state,reason,state,state,row.occurrenceId,transitionId),
      this.insertOccurrence(row.id, nextId, dueAt, changed, transitionId),
    ])
    return !!transition.meta.changes
  }

  private insertOccurrence(scheduleId: string, id: string, dueAt: string, guard = '1', ...args: string[]) {
    const noticeAt = new Date(Date.parse(dueAt) - advanceNoticeMs).toISOString()
    return this.db.prepare(`INSERT INTO survey_occurrences(id,schedule_id,due_at,notice_at,state)
      SELECT ?,s.id,?,?,'scheduled' FROM survey_schedules s WHERE s.id=? AND s.armed=1 AND s.stopped_at IS NULL AND ${guard}`)
      .bind(id,dueAt,noticeAt,scheduleId,...args)
  }

  private audit(identity: SurveyIdentity, kind: string, subject: string, now: string, guard: string, ...args: string[]) {
    return this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,?,?,(SELECT id FROM operators WHERE id=? AND workspace_id=?),'survey-schedule',?,'{}',? WHERE ${guard}`)
      .bind(ulid(),identity.workspaceId,kind,identity.operatorId,identity.workspaceId,subject,now,...args)
  }
}
