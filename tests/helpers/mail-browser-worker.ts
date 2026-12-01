import worker from '../../src/server'
import { mailEdge } from './mail-edge'
export default { ...worker, async fetch(request: Request, env: Parameters<typeof worker.fetch>[1], execution: ExecutionContext) {
  if (new URL(request.url).pathname === '/__test/cron' && request.method === 'POST' && request.headers.get('x-rer-dev-key') === env.RER_DEV_KEY) {
    await worker.scheduled({ scheduledTime: Date.now(), cron: '* * * * *', noRetry() {} } as ScheduledController, env)
    return new Response(null, { status: 204 })
  }
  const url = new URL(request.url)
  if (url.pathname === '/__test/attachment-count' && request.method === 'GET' && request.headers.get('x-rer-dev-key') === env.RER_DEV_KEY) {
    const responseId = url.searchParams.get('responseId')
    const flowId = url.searchParams.get('flowId')
    const flow = await env.DB.prepare('SELECT workspace_id AS workspaceId FROM flows WHERE id=?').bind(flowId).first<{ workspaceId: string }>()
    if (!flow || !responseId) return new Response(null, { status: 404 })
    const { objects } = await env.FORM_ASSETS.list({ prefix: `uploads/${flow.workspaceId}/${flowId}/${responseId}/` })
    return Response.json({ count: objects.length })
  }
  return await mailEdge(request, env) ?? worker.fetch(request, env, execution)
} }
