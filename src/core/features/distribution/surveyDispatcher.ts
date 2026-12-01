import type { MailSender } from '../../../base/operator-auth/index.mjs'
import { PencilError } from '../../shared/errors'
import { pinSurveyCollector } from '../collectors/surveyCollector'
import { surveyLaunchPrefix, type InvitationLaunches } from './launches'
import { scheduledSurveyRows, type SurveyOccurrence, type SurveySchedules } from './surveySchedules'
import { sendSurveyNotices } from './surveyNotices'

export class SurveyDispatcher {
  constructor(private readonly db: D1Database, private readonly schedules: SurveySchedules, private readonly invitations: InvitationLaunches,
    private readonly mail: { sender: MailSender; from: string; origin: string }) {}

  async run(now: string) {
    const due = await this.db.prepare(`${scheduledSurveyRows} WHERE s.armed=1 AND o.due_at<=? AND
      (o.state='launching' OR (o.state='scheduled' AND s.stopped_at IS NULL))
      ORDER BY o.due_at,o.id LIMIT 20`).bind(now).all<SurveyOccurrence>()
    for (const occurrence of due.results) await this.launch(occurrence, now)
    await sendSurveyNotices(this.db, this.mail, now)
  }

  private async launch(occurrence: SurveyOccurrence, now: string) {
    if (occurrence.state === 'scheduled') await pinSurveyCollector(this.db, occurrence.occurrenceId, now)
    const row = await this.db.prepare(`${scheduledSurveyRows} WHERE o.id=? AND o.state='launching'`)
      .bind(occurrence.occurrenceId).first<SurveyOccurrence>()
    if (!row) return
    if (!row.revisionId || !row.collectorId) {
      await this.schedules.finish(row, 'failed', now, 'The flow had no open published revision at launch.')
      return
    }
    if (row.channel === 'email') {
      try {
        const launch = await this.invitations.launch({
          workspaceId: row.workspaceId, flowId: row.flowId, operatorId: row.operatorId ?? '',
          segmentId: row.segmentId ?? undefined, collectorId: row.collectorId, commandKey: surveyLaunchPrefix + row.occurrenceId,
          occurrence: { id: row.occurrenceId, revisionId: row.revisionId, now },
        })
        if (!launch.complete) return
      } catch (error) {
        if (!(error instanceof PencilError)) throw error
        await this.schedules.finish(row, 'failed', now, error.message)
        return
      }
    }
    await this.schedules.finish(row, 'launched', now, null)
  }
}
