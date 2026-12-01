import type { MailSender } from '../../../base/operator-auth/index.mjs'
import type { MailConfiguration } from '../../platform/mail'
import { civilParts, nextDay } from '../../shared/civilTime'
import { disclosureThreshold } from '../analysis/disclosure'
import { insideSendingWindow } from '../distribution'
import { advanceReportSchedule, claimReportDelivery, dueReportSchedules, finishReportDelivery, interruptReportDeliveries, liveReportRecipient, reportEvidenceChanged, reportEvidenceGeneration, reportRecipients, savedViewDetail, type DueReport } from '../reporting/server'
import { notificationSenderError } from './compose'
import { composeScheduledReport } from './report-schedule-mail'

export class ReportScheduleDispatcher {
  constructor(private readonly db: D1Database, private readonly sender: MailSender, private readonly origin: string,
    private readonly from: string, private readonly configurationFailure: string | null, private readonly mailProvider: MailConfiguration['kind'],
    private readonly ownerEmail: string | null = null) {}

  get availability() {
    const unavailableReason = this.mailProvider === 'none' ? 'Email is turned off for this installation.'
      : this.configurationFailure ?? notificationSenderError(this.from, this.mailProvider)
    return { unavailableReason, ownerEmail: this.ownerEmail }
  }

  async run(now: Date) {
    await interruptReportDeliveries(this.db, new Date())
    // The workspace's civil date can already be tomorrow in UTC.
    const latestDate = nextDay(now.toISOString().slice(0, 10))
    let cursor = ''
    while (true) {
      const schedules = await dueReportSchedules(this.db, latestDate, cursor)
      if (!schedules.length) return
      for (const due of schedules) {
        if (due.dueDate <= civilParts(now, due.timeZone).day && insideSendingWindow(now, due)) await this.deliver(due)
      }
      cursor = schedules.at(-1)!.viewId
    }
  }

  private async deliver(due: DueReport) {
    const recipients = await reportRecipients(this.db, due)
    const prepared = recipients.length ? await this.prepare(due) : null
    for (const recipient of recipients) {
      const id = await claimReportDelivery(this.db, due, recipient.id, new Date().toISOString())
      if (!id) continue
      if (prepared && await this.reportChanged(prepared)) {
        await finishReportDelivery(this.db, id, 'defer')
        break
      }
      const live = await liveReportRecipient(this.db, due, id)
      const now = new Date()
      // No provider call has started. Release an invalidated claim so an edit
      // that keeps this recipient can still deliver the same due occurrence.
      if (!live || due.dueDate > civilParts(now, live.timeZone).day || !insideSendingWindow(now, live)) {
        await finishReportDelivery(this.db, id, 'defer')
        continue
      }
      await finishReportDelivery(this.db, id, prepared ? await this.send(id, live.email, prepared.message) : 'failed')
    }
    await advanceReportSchedule(this.db, due)
  }

  private async prepare(due: DueReport) {
    if (this.availability.unavailableReason) return null
    try {
      const generation = await reportEvidenceGeneration(this.db, due.workspaceId)
      const { view, report } = await savedViewDetail(this.db, due.workspaceId, due.viewId)
      return {
        evidence: { workspaceId: due.workspaceId, flowId: view.flowId, cutoff: view.cutoff, generation },
        threshold: report.threshold,
        message: composeScheduledReport(report, due, this.origin),
      }
    } catch {
      // Preparation failed before transport. Record a failed occurrence per eligible recipient.
      return null
    }
  }

  private async reportChanged(prepared: NonNullable<Awaited<ReturnType<ReportScheduleDispatcher['prepare']>>>) {
    const [changed, threshold] = await Promise.all([
      reportEvidenceChanged(this.db, prepared.evidence),
      disclosureThreshold(this.db, prepared.evidence.workspaceId),
    ])
    return changed || threshold > prepared.threshold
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
