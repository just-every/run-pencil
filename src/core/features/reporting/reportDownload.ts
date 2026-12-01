import type { PencilPlatform } from '../../platform/runtime'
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

export async function downloadSavedReport(platform: PencilPlatform, workspaceId: string, viewId: string, format: ReportFormat) {
  const db = platform.databaseBinding
  return download(platform, await sharedReport(db, await loadSavedView(db, workspaceId, viewId)), format)
}

export async function downloadCurrentReport(platform: PencilPlatform, actor: ReportActor, flowId: string, definition: SavedViewDefinition, format: ReportFormat, allRevisions: boolean) {
  const db = platform.databaseBinding
  return download(platform, await sharedReport(db, await prepareSavedView(db, actor, flowId, definition, allRevisions)), format)
}

async function download(platform: PencilPlatform, report: SharedReport, format: ReportFormat) {
  const body = await render(platform, report, format)
  const name = report.name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
  const filename = `pencil-report${name ? `-${name}` : ''}.${format}`
  return new Response(body, { headers: {
    'Content-Type': contentTypes[format],
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  } })
}

async function render(platform: PencilPlatform, report: SharedReport, format: ReportFormat) {
  // Keep the writers out of the ordinary results and shared-link request paths.
  switch (format) {
    case 'pdf': {
      const { reportPdf } = await import('./report-files/pdf')
      const readUnicodeFont = async () => {
        const url = new URL('/fonts/unifont-13.0.06.ttf.gz', platform.configuration.appOrigin)
        const response = await platform.fetchAsset(new Request(url))
        if (!response.ok || !response.body) throw new Error('The PDF report font is unavailable.')
        return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      }
      return new Blob([await reportPdf(report, readUnicodeFont)])
    }
    case 'pptx': return new Blob([await (await import('./report-files/pptx')).reportPptx(report)])
    case 'xlsx': return (await import('./report-files/xlsx')).reportXlsx(report)
  }
}
