import { createFileRoute } from '@tanstack/react-router'
import { editorLeaf } from '../editor/leaf'
import { PaymentsPage } from '../core/features/payments/ui/PaymentsPage'
export const Route = createFileRoute('/app/payments')({
  validateSearch: (search: Record<string, unknown>): { form?: string } => typeof search.form === 'string' && search.form.length <= 200 ? { form: search.form } : {},
  component: editorLeaf(Page),
})
function Page() { return <PaymentsPage form={Route.useSearch().form} /> }
