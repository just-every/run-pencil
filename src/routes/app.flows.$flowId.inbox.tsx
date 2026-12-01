import { createFileRoute } from '@tanstack/react-router'
import { InboxPage } from '../core/features/submissions/ui/InboxPage'
import { resourceId } from '../core/shared/validation'

export const Route = createFileRoute('/app/flows/$flowId/inbox')({
  validateSearch: (search: Record<string, unknown>): { submission?: string } => ({ submission: resourceId.safeParse(search.submission).data }),
  component: Page,
})
function Page() {
  const { flowId } = Route.useParams()
  const { submission } = Route.useSearch()
  return <InboxPage key={JSON.stringify([flowId, submission])} flowId={flowId} initialSubmission={submission} />
}
