import { editorLeaf } from '../editor/leaf'
import { createFileRoute, Link } from '@tanstack/react-router'
import { loadPrivateDashboard } from '../core/app/loaders'
import { DashboardPage } from '../core/features/dashboard/ui/DashboardPage'
export const Route = createFileRoute('/app/')({ loader: () => loadPrivateDashboard(), component: editorLeaf(Page) })
function Page() {
  const data = Route.useLoaderData()
  return data.mode === 'flows' ? <DashboardPage initialData={data} /> : <section aria-labelledby="report-catalog-title">
    <h1 className="display" id="report-catalog-title">Reports</h1>
    {data.flows.length ? <ul className="operator-list">{data.flows.map(flow => <li key={flow.id} className="panel flow-card">
      <Link className="focus-ring" to="/app/flows/$flowId/results" params={{ flowId: flow.id }}>{flow.title}</Link>
    </li>)}</ul> : <p className="muted">No published forms yet.</p>}
  </section>
}
