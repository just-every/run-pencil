import { createFileRoute } from '@tanstack/react-router'
import { editorLeaf } from '../editor/leaf'
import { PaymentSupportPage } from '../core/features/payments/ui/PaymentSupportPage'

export const Route = createFileRoute('/app/payment-support')({ component: editorLeaf(PaymentSupportPage) })
