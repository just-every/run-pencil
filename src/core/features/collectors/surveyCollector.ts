import { admittedResponseSql } from '../payments/admission'

/** The occurrence's published revision and fresh collector are committed together. */
export async function pinSurveyCollector(db: D1Database, occurrenceId: string, now: string) {
  const collectorId = `survey:${occurrenceId}`
  await db.batch([
    db.prepare(`UPDATE survey_occurrences SET state='launching',launched_at=?,
      revision_id=(SELECT v.id FROM survey_schedules s JOIN flows f ON f.id=s.flow_id
        JOIN flow_revisions v ON v.flow_id=f.id AND v.is_current=1 AND v.state='published'
        WHERE s.id=survey_occurrences.schedule_id AND f.status='open' AND v.admission_closed_at IS NULL
        AND (v.deadline_at IS NULL OR v.deadline_at>?)
        AND (v.target_completed_responses IS NULL OR (SELECT count(*) FROM responses admitted
          WHERE admitted.revision_id=v.id AND ${admittedResponseSql('admitted')})<v.target_completed_responses))
      WHERE id=? AND state='scheduled' AND due_at<=?
      AND EXISTS(SELECT 1 FROM survey_schedules s WHERE s.id=schedule_id AND s.armed=1 AND s.stopped_at IS NULL)`)
      .bind(now, now, occurrenceId, now),
    db.prepare(`INSERT INTO collectors(id,flow_id,name,channel,public_key,created_at,updated_at)
      SELECT ?,s.flow_id,s.name||' · '||substr(o.due_at,1,16),
        CASE s.channel WHEN 'public' THEN 'web' ELSE 'email' END,lower(hex(randomblob(16))),o.launched_at,o.launched_at
      FROM survey_occurrences o JOIN survey_schedules s ON s.id=o.schedule_id
      WHERE o.id=? AND o.state='launching' AND o.revision_id IS NOT NULL AND o.collector_id IS NULL`)
      .bind(collectorId, occurrenceId),
    db.prepare(`UPDATE survey_occurrences SET collector_id=? WHERE id=? AND state='launching'
      AND collector_id IS NULL AND revision_id IS NOT NULL`).bind(collectorId, occurrenceId),
  ])
}
