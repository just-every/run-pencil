import type { SavedViewDefinition, SharedReport } from './savedModel'
import { sharedReport } from './sharedReport'
import { loadSavedView } from './savedRepository'
import { prepareSavedView, type ReportActor } from './savedService'
import type { ReportFormat } from './reportFormat'

const contentTypes = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} satisfies Record<ReportFormat, string>

export async function downloadSavedReport(db: D1Database, workspaceId: string, viewId: string, format: ReportFormat) {
  return download(await sharedReport(db, await loadSavedView(db, workspaceId, viewId)), format)
}

export async function downloadCurrentReport(db: D1Database, actor: ReportActor, flowId: string, definition: SavedViewDefinition, format: ReportFormat) {
  return download(await sharedReport(db, await prepareSavedView(db, actor, flowId, definition)), format)
}

async function download(report: SharedReport, format: ReportFormat) {
  const body = await render(report, format)
  const name = report.name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
  const filename = `pencil-report${name ? `-${name}` : ''}.${format}`
  return new Response(body, { headers: {
    'Content-Type': contentTypes[format],
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  } })
}

async function render(report: SharedReport, format: ReportFormat) {
  // Keep the writers out of the ordinary results and shared-link request paths.
  switch (format) {
    case 'pdf': return new Blob([await (await import('./report-files/pdf')).reportPdf(report)])
    case 'pptx': return new Blob([await (await import('./report-files/pptx')).reportPptx(report)])
    case 'xlsx': return (await import('./report-files/xlsx')).reportXlsx(report)
  }
}
