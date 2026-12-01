import { can } from '../core/shared/workspaceRoles'
import { createFileRoute, redirect } from '@tanstack/react-router'
export const Route = createFileRoute('/app/flows/$flowId/')({ beforeLoad: ({ params, context }) => { throw redirect({ to: can(context.role, 'edit flows') ? '/app/flows/$flowId/builder' : '/app/flows/$flowId/results', params, replace: true }) } })
