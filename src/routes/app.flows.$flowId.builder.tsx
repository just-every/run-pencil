import { editorLeaf } from '../editor/leaf'
import { createFileRoute } from '@tanstack/react-router'
import { FlowBuilderPage } from '../core/features/flows/ui/FlowBuilderPage'

export const Route = createFileRoute('/app/flows/$flowId/builder')({
  component: editorLeaf(Page),
  validateSearch: (search: Record<string, unknown>): { step?: string; panel?: 'share' } =>
    ({ ...(typeof search.step === 'string' && search.step.length <= 200 ? { step: search.step } : {}), ...(search.panel === 'share' ? { panel: 'share' as const } : {}) }),
})

function Page() {
  const { flowId } = Route.useParams()
  const { step, panel } = Route.useSearch()
  return <FlowBuilderPage key={flowId} requestedStep={step} initialSharing={panel === 'share'} />
}
