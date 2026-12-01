import { createFileRoute, Link } from '@tanstack/react-router'
import { ReportFigures } from '../core/features/results/ui/ReportFigures'
import { loadSavedReport } from '../core/features/results/ui/sharedReportLoader'
import '../core/features/results/ui/crosstab.css'

export const Route = createFileRoute('/app/saved-views/$viewId')({
  loader: ({ params }) => loadSavedReport({ data: { viewId: params.viewId } }),
  component: SavedReportPage,
})

function SavedReportPage() {
  const { flowId, report } = Route.useLoaderData()
  return <section className="panel results-card">
    <Link className="quiet-button focus-ring" to="/app/flows/$flowId/results" params={{ flowId }}>Back to form results</Link>
    <ReportFigures report={report} />
  </section>
}
