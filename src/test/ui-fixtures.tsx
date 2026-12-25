import { createBrowserHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { BuilderDraft, DashboardFlow, FlowResults, Ledger, WorkspaceSettings } from '../core/app/api'
import type { PublicSeedConfig } from '../core/shared/config'
import { UnsavedChangesProvider } from '../core/shared/ui/UnsavedChanges'
import { OperatorShellPage } from '../core/features/shell/ui/OperatorShellPage'

export const config: PublicSeedConfig = {
  organizationName: 'Review workspace', productName: 'Pencil', publicFlowSlug: 'review', publicFlowBusinessName: 'Review business',
  publicFlowPurpose: 'Improve the next visit.', publicFlowTheme: { accent: '#4f6b3a', background: '#fbfaf6', surface: '#ffffff', text: '#1e2124' }, showPoweredByCredit: false,
}
export const workspace: WorkspaceSettings = { id: 'workspace', name: 'Review workspace', timeZone: 'Australia/Brisbane', sendingWindowStart: '09:00', sendingWindowEnd: '17:00', reminderDelayHours: 48, embedAllowedOrigins: [] }
export const flow: DashboardFlow = { analysis: null, id: 'flow', title: 'Visit review', slug: 'review', status: 'open', draftVersion: 1, lastActivityAt: '2026-10-02T00:00:00.000Z', closedItselfAt: null, changedSinceClosing: false,completedResponses: 1, unpaidResponses: 0, totalCompletedResponses: 1, totalUnpaidResponses: 0, heldResponses: 0, closedAtLimit: false, starts: 2, audience: { launchedParticipants: 0, eligibleParticipants: 0 } }
export const draft: BuilderDraft = {
  flow: { ...flow }, revision: { id: 'revision', number: 1, publishedAt: null, deadlineAt: null, targetCompletedResponses: null },
  steps: [
    { id: 'question', position: 0, generated: false, kind: 'question', questionType: 'long_text', prompt: 'How can we improve?', helperText: null, required: true, nextStepId: 'completion', questionSettings: null },
    { id: 'completion', position: 1, generated: false, kind: 'completion', questionType: null, prompt: 'Thank you', helperText: null, required: false, nextStepId: null, questionSettings: null },
  ], choices: [], branchRules: [],
}
export const results: FlowResults = { followUp: { qualifying: 0, onTime: 0, rate: null }, flow, allRevisions:false,responsesOnOtherRevisions:0,heldResponses:0,heldOnOtherRevisions:[],cutoff:'2026-10-02T00:00:00.000Z',rateNumerator:1,rateDenominator:2,rateBasis:'views',views:2,durationSamples:1,totalCompletionMilliseconds:3000, revision: { ...draft.revision, publishedAt: '2026-10-02T00:00:00.000Z' }, starts: 2, completedResponses: 1, liveCompletedResponses: 1, importedResponses: 0, testResponses: 0, unpaidResponses: 0, completionRate: .5, averageCompletionMilliseconds: 3000, deviceStarts: { mobile: 1, tablet: 0, desktop: 1 } }
export const ledger: Ledger = { flow, cutoff: '2026-10-02T00:00:00.000Z', filter: {}, revisions: [{ hiddenFields: [], calculations: [], id: 'revision', number: 1, isCurrent: 1 }], total: 0, responses: [] }

/** Client unit harness only: no runtime session, cookie or external browser. */
export function renderOperator(page: ReactNode, path: string, shell = false) {
  window.history.replaceState({}, '', path)
  const history = createBrowserHistory()
  const root = createRootRoute({ component: () => <UnsavedChangesProvider>{shell ? <OperatorShellPage config={config} editorEnabled={false} /> : <Outlet />}</UnsavedChangesProvider> })
  const routes = ['/app', '/app/settings', '/app/flows/$flowId/builder', '/app/flows/$flowId/results', '/signin'].map((routePath) => createRoute({
    getParentRoute: () => root, path: routePath,
    component: () => routePath === path || routePath.replace('$flowId', 'flow') === path ? page : <h1>Destination {routePath}</h1>,
  }))
  const router = createRouter({ routeTree: root.addChildren(routes), history, defaultPendingMinMs: 0 })
  const rendered = render(<RouterProvider router={router} />)
  return { router, ...rendered, dispose() { rendered.unmount(); history.destroy() } }
}
