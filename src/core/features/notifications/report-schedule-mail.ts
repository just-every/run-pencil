import type { SharedReport } from '../reporting'

const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

/** Render only the shared projection's display fields, never its filters or IDs. */
function* reportLines(report: SharedReport) {
  for (const cohort of report.cohorts) {
    yield `\n${cohort.name}\nResponses: ${cohort.responseCount}`
    if (cohort.breakdownWithheld) {
      yield cohort.reason!
      continue
    }
    // Show withheld tables before the summaries so even a long report explains the suppression.
    for (const cross of cohort.crosstabs) if (cross.withheld) yield cross.reason
    for (const question of cohort.questions) {
      if (report.charts.length && !report.charts.includes(question.id)) continue
      yield `\n${question.prompt}\n${question.answered} answered · ${question.unanswered} unanswered`
      for (const bucket of question.distribution) yield `${bucket.label}: ${bucket.count}`
      if (question.note) yield question.note
    }
    for (const cross of cohort.crosstabs) {
      if (cross.withheld) continue
      const table = cross.table
      yield `\n${table.rowDimension.label} × ${table.columnDimension.label}`
      for (const [i, row] of table.rows.entries()) {
        for (const [j, column] of table.columns.entries()) {
          const cell = table.cells[i][j]
          yield `${row.label} × ${column.label}: ${cell.suppressed ? 'suppressed' : cell.count}`
        }
      }
    }
  }
}

export function composeScheduledReport(report: SharedReport, due: { viewId: string; dueDate: string; timeZone: string }, origin: string) {
  const url = new URL(`/app/saved-views/${encodeURIComponent(due.viewId)}`, origin)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid scheduled report origin.')
  const timing = `Scheduled for ${due.dueDate} (${due.timeZone}). Evidence cutoff ${report.cutoff}. Disclosure threshold ${report.threshold}.`
  let figures = ''
  for (const line of reportLines(report)) {
    // Leave room for HTML escaping and the relay's body limit. Keep figures intact.
    if ((figures.length + line.length) > 9_000) {
      figures += '\nSign in for the rest of the report.\n'
      break
    }
    figures += `${line}\n`
  }
  const footer = 'This is an automated report. Replies are not monitored.'
  return {
    subject: `Scheduled report: ${report.name.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 180)}`,
    text: `${report.name}\n${timing}\n${figures}\nSign in to view the saved report: ${url.href}\n\n${report.protectionNotice}\n${footer}`,
    html: `<html><body><h1 dir="auto">${escape(report.name)}</h1><p>${escape(timing)}</p><pre dir="auto" style="white-space:pre-wrap;font:inherit">${escape(figures)}</pre><p><a href="${escape(url.href)}">Sign in to view the saved report</a></p><p>${escape(report.protectionNotice)}</p><p>${footer}</p></body></html>`,
    headers: { 'Auto-Submitted': 'auto-generated' },
  }
}
