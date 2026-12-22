/** A Business request left waiting by Pencil 0.7.38 or earlier saved nothing a later yes could be checked
 * against, so the update closed it. Only those carry this code. The shared door's words tell an agent to
 * leave such a request closed; here the right next step is to ask again, and the person should know why. */
const code = 'approval_unbound'
const forPerson = 'This request was waiting when Pencil was updated, and the update ended it. Nothing ran. The agent can ask again.'
const forAgent = JSON.stringify({ code, message: 'Pencil was updated while this request waited, and the update ended it. Nothing ran.',
  next: 'Ask again: the same call with a new idempotency_key (a read: without requestState) opens a new request.' })

type Answer = { result?: { content?: { type: string; text: string }[]; _meta?: Record<string, { code?: string }> } }

export async function updateNotice(request: Request, response: Response): Promise<Response> {
  const type = response.headers.get('content-type') ?? ''
  if (type.startsWith('text/html')) return new HTMLRewriter().on(`[data-approval-code="${code}"]`, {
    element(state) { state.after(`<p data-update-notice>${forPerson}</p>`, { html: true }) },
  }).transform(response)
  if (new URL(request.url).pathname !== '/mcp' || !type.startsWith('application/json')) return response
  const text = await response.clone().text()
  if (!text.includes(code)) return response
  const answer = JSON.parse(text) as Answer
  if (answer.result?._meta?.['com.runeditrun/error']?.code !== code) return response
  answer.result.content = [{ type: 'text', text: forAgent }]
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify(answer), { status: response.status, headers })
}
