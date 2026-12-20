import { createFileRoute } from '@tanstack/react-router'
import { InboxPage } from '../core/features/submissions/ui/InboxPage'
export const Route = createFileRoute('/app/flows/$flowId/inbox')({
  validateSearch: (search): { followUp?: string } =>
    typeof search.followUp === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(search.followUp) ? { followUp: search.followUp } : {},
  component: Page,
})
function Page() {
  const { flowId } = Route.useParams()
  const { followUp } = Route.useSearch()
  return <InboxPage key={flowId + (followUp ?? '')} flowId={flowId} followUp={followUp} />
}
