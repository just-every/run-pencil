import type { MailSender } from '../../../base/operator-auth/index.mjs'
import type { MailConfiguration } from '../../platform/mail'
import { workspaceToday } from '../actions'
import { insideSendingWindow } from '../distribution'
import { advanceReportSchedule, claimReportDelivery, dueReportSchedules, finishReportDelivery, interruptReportDeliveries, liveReportRecipient, reportRecipients, savedViewDetail, type DueReport } from '../reporting'
import { notificationSenderError } from './compose'
import { composeScheduledReport } from './report-schedule-mail'

export class ReportScheduleDispatcher {
  constructor(private readonly db: D1Database, private readonly sender: MailSender, private readonly origin: string,
    private readonly from: string, private readonly configurationFailure: string | null, private readonly mailProvider: MailConfiguration['kind']) {}

  async run(now: Date) {
    await interruptReportDeliveries(this.db, new Date())
    // The workspace's civil date can already be tomorrow in UTC.
    const latestDate = new Date(now.valueOf() + 86_400_000).toISOString().slice(0, 10)
    let cursor = ''
    while (true) {
      const schedules = await dueReportSchedules(this.db, latestDate, cursor)
      if (!schedules.length) return
      for (const due of schedules) {
        if (due.dueDate <= workspaceToday(due.timeZone, now) && insideSendingWindow(now, due)) await this.deliver(due)
      }
      cursor = schedules.at(-1)!.viewId
    }
  }

  private async deliver(due: DueReport) {
    const recipients = await reportRecipients(this.db, due)
    const message = recipients.length ? await this.prepare(due) : null
    for (const recipient of recipients) {
      const id = await claimReportDelivery(this.db, due, recipient.id, new Date().toISOString())
      if (!id) continue
      const live = await liveReportRecipient(this.db, due, id)
      const now = new Date()
      if (!live) await finishReportDelivery(this.db, id, 'cancelled')
      else if (due.dueDate > workspaceToday(live.timeZone, now) || !insideSendingWindow(now, live)) await finishReportDelivery(this.db, id, 'defer')
      else await finishReportDelivery(this.db, id, message ? await this.send(id, live.email, message) : 'failed')
    }
    await advanceReportSchedule(this.db, due)
  }

  private async prepare(due: DueReport) {
    if (this.configurationFailure || notificationSenderError(this.from, this.mailProvider)) return null
    try {
      const { report } = await savedViewDetail(this.db, due.workspaceId, due.viewId)
      return composeScheduledReport(report, due, this.origin)
    } catch {
      // Preparation failed before transport. Record a failed occurrence per eligible recipient.
      return null
    }
  }

  private async send(id: string, email: string, message: ReturnType<typeof composeScheduledReport>) {
    try {
      const result = await this.sender.send({ deliveryId: id, from: this.from, to: [email], ...message })
      if (result.status === 'accepted' || result.status === 'development') return 'sent'
      if (result.status === 'rejected' || result.status === 'rate_limited') return 'failed'
    } catch { /* The provider may have accepted it. Keep the claim and do not resend. */ }
    return 'unknown'
  }
}
