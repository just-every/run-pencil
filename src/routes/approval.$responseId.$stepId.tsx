import { createFileRoute } from '@tanstack/react-router'
import { ExternalApprovalPage } from '../core/features/submissions/ui/ExternalApprovalPage'

export const Route = createFileRoute('/approval/$responseId/$stepId')({
  head: () => ({ meta: [{ title: 'Submission review · Pencil' }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: ApprovalPage,
})

function ApprovalPage() {
  const { responseId, stepId } = Route.useParams()
  return <ExternalApprovalPage key={JSON.stringify([responseId, stepId])} responseId={responseId} stepId={stepId} />
}
