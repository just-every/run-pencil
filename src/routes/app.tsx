import { createFileRoute } from '@tanstack/react-router'
import { loadPublicConfig, requireOperator } from '../core/app/loaders'
import { UnsavedChangesProvider } from '../core/shared/ui/UnsavedChanges'
import { OperatorShellPage } from '../core/features/shell/ui/OperatorShellPage'
import { LoadProblem } from '../core/app/ui/LoadProblem'
export const Route = createFileRoute('/app')({ beforeLoad: ({ location }) => requireOperator({ data: { pathname: location.pathname } }), loader: () => loadPublicConfig(), component: Page, errorComponent: ({ error }) => <LoadProblem message={error instanceof Error ? error.message : 'This page could not load.'} />, notFoundComponent: () => <LoadProblem message="Page not found" /> })
function Page() { const { editorEnabled, role } = Route.useRouteContext(); return <UnsavedChangesProvider><OperatorShellPage config={Route.useLoaderData()} editorEnabled={editorEnabled} role={role} /></UnsavedChangesProvider> }
