import { editorLeaf } from '../editor/leaf'
import { createFileRoute } from '@tanstack/react-router'
import { FlowBuilderPage } from '../core/features/flows/ui/FlowBuilderPage'

export const Route = createFileRoute('/app/flows/$flowId/builder')({
  component: editorLeaf(Page),
  validateSearch: (search: Record<string, unknown>): { step?: string } =>
    typeof search.step === 'string' && search.step.length <= 200 ? { step: search.step } : {},
})

function Page() {
  const { flowId } = Route.useParams()
  const { step } = Route.useSearch()
  return <FlowBuilderPage key={flowId} requestedStep={step} />
}
