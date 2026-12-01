import type { WorkspacePermission } from '../shared/workspaceRoles'

type RouteRule = [permission: WorkspacePermission, paths: RegExp, methods?: readonly string[]]

// Match the registered Hono route, not strings supplied as route parameters.
// Rules are ordered from exceptions to their enclosing route family.
const apiRules: RouteRule[] = [
  ['manage installation as Owner', /^\/(?:backup\/[^/]+|payments(?:\/:responseId\/refund|\/reconcile))$/],
  ['manage actions', /^\/operators\/options$/],
  ['manage operators', /^\/operators(?:\/:operatorId(?:\/role)?)?$/],
  ['manage settings', /^\/workspace$/, ['PUT']],
  ['manage settings', /^\/brand(?:\/logo)?$/],
  ['manage settings', /^\/analysis\/policies$/],
  ['manage connections', /^\/(?:connections\/|webhooks(?:\/|$)|integration-deliveries$|chat\/deliveries\/|google-sheet\/deliveries\/|flows\/:flowId\/(?:chat|google-sheet)(?:\/|$))/],
  ['manage retention', /^\/flows\/:flowId\/retention$/],
  ['manage privacy requests', /^\/privacy\//],
  ['read audit log', /^\/audit(?:\/|$)/],
  ['retire templates', /^\/templates\/:templateId$/, ['DELETE']],
  ['publish flows', /^\/flows\/:flowId\/(?:publish|close|reopen|archive|restore)$/],
  ['manage distribution', /^\/(?:distribution\/|flows\/:flowId\/(?:distribution|collectors|qr|access|identity-links)(?:\/|$))/],
  ['export responses', /^\/(?:export-worker\.js|flows\/:flowId\/responses\/export(?:\/start)?)$/],
  ['read response ledger', /^\/payments$/, ['GET', 'HEAD']],
  ['read response ledger', /^\/(?:flows\/:flowId\/(?:ledger|submissions(?:\/options|\/read|\/:responseId))|revisions\/:revisionId\/quarantine|responses\/:responseId\/versions(?:\/download)?)$/],
  ['manage responses', /^\/(?:flows\/:flowId\/submissions\/|responses\/:responseId(?:$|\/(?:release|quarantine)$))/],
  ['read flow results', /^\/(?:flows\/:flowId\/(?:devices|trends|crosstab|questions(?:\/compare|\/text)?|traffic|coding\/(?:answers|counts|crosstab|suggestions))|responses\/:responseId\/answers\/[^/]+\/codes\/[^/]+|codes|coding\/suggestions\/:[^/]+)$/],
  ['read flow results', /^\/(?:saved-views(?:\/[^/]+)?|report-dashboards(?:\/[^/]+)?|flows\/:flowId\/saved-views)$/, ['POST', 'PUT']],
  ['read flow results', /^\/(?:saved-views\/:viewId\/shares|report-shares\/:shareId|answer-alerts(?:\/|$)|notifications\/|flows\/:flowId\/notifications$)/],
  ['read reports', /^\/(?:dashboard|flows\/:flowId\/(?:results|saved-views)|saved-views(?:\/:viewId)?|report-dashboards(?:\/:dashboardId)?)$/, ['GET', 'HEAD']],
  ['read flow results', /^\/workspace$/, ['GET', 'HEAD']],
  ['edit flows', /^\/(?:flows(?:$|\/:flowId\/(?:draft(?:\/|$)|duplicate$|templates$|address$|preview-image$|rewrites$))|templates(?:$|\/:templateId\/flows$)|rewrites\/|imports(?:\/|$)|studio(?:\/|$))/],
  ['run analysis', /^\/(?:analysis(?:\/|$)|analysis-attention(?:\/|$))/],
  ['manage actions', /^\/actions(?:\/|$)/],
]

export function operatorApiPermission(method: string, registeredPath: string) {
  const path = registeredPath.slice('/api/app'.length)
  return apiRules.find(([, paths, methods]) => paths.test(path) && (!methods || methods.includes(method)))?.[0]
}

export function installationApi(registeredPath: string) {
  return /^\/api\/app\/(?:backup\/|connections\/|payments\/(?:reconcile$|:responseId\/refund$))/.test(registeredPath)
}

const pageRules: ReadonlyArray<[WorkspacePermission, RegExp]> = [
  ['read reports', /^\/app(?:\/flows(?:\/[^/]+(?:\/results)?)?)?$/],
  ['edit flows', /^\/app\/(?:flows\/[^/]+\/builder|import)$/],
  ['manage responses', /^\/app\/flows\/[^/]+\/inbox$/],
  ['manage distribution', /^\/app\/audience$/],
  ['run analysis', /^\/app\/analysis(?:\/[^/]+)?$/],
  ['manage actions', /^\/app\/actions(?:\/[^/]+)?$/],
  ['manage settings', /^\/app\/settings$/],
  ['read audit log', /^\/app\/audit$/],
  ['manage installation as Owner', /^\/app\/(?:backup|payments)$/],
]

export function operatorPagePermission(pathname: string) {
  let path
  try { path = decodeURI(pathname).replace(/\/+$/, '') } catch { return undefined }
  return pageRules.find(([, paths]) => paths.test(path))?.[0]
}
