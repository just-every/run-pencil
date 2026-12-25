import type { AiHold } from '../core/platform/ai/hold'

/** The shared Agents page speaks of agents only. In Pencil its Pause also holds Pencil's own AI, so the page says that too. */
export async function aiHoldNotice(request: Request, response: Response, hold: AiHold): Promise<Response> {
  if (new URL(request.url).pathname !== '/agents' || !(response.headers.get('content-type') ?? '').startsWith('text/html')) return response
  const words = (await hold.reasons()).length
    ? 'Pencil’s own AI is on hold too: analysis, question rewrites and generated drafts. What waits is kept.</p><p><a href="/app/analysis">See what waits</a>'
    : 'Pause also holds Pencil’s own AI: analysis, question rewrites and generated drafts.'
  return new HTMLRewriter().on('[data-agents-state]', { element(state) { state.after(`<p data-ai-hold>${words}</p>`, { html: true }) } }).transform(response)
}
