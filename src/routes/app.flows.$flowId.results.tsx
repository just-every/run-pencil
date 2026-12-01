import { AggregateResultsPage } from '../core/features/results/ui/AggregateResultsPage'
import { can } from '../core/shared/workspaceRoles'
import { editorLeaf } from '../editor/leaf'
import { createFileRoute } from '@tanstack/react-router'
import { ResultsPage } from '../core/features/results/ui/ResultsPage'
export const Route = createFileRoute('/app/flows/$flowId/results')({  component: editorLeaf(Page) })
function Page(): React.JSX.Element {
  const { flowId } = Route.useParams()
  const { role } = Route.useRouteContext()
  return can(role, 'read flow results') ? <ResultsPage key={flowId} role={role} /> : <AggregateResultsPage key={flowId} flowId={flowId} />
}
