import { randomUUID } from 'node:crypto'
import type { signedWorker } from './signed-worker'

export async function workshop({ api, door }: Awaited<ReturnType<typeof signedWorker>>) {
  const webhookSecret = 'whsec_' + randomUUID()
  const connect = (secretKey: string) => api('/api/app/connections/payment', { secretKey, webhookSecret }, 'PUT')
  const fixtureKey = 'rk_test_' + randomUUID().replaceAll('-', '')
  await connect(fixtureKey)
  const tools = (await door.mcp('tools/list')).result.tools
  const examples = tools.find((tool: { name: string }) => tool.name === 'pencil.flows.add_step').inputSchema.properties.step.examples
  const { id } = await api('/api/app/flows', { title: 'Workshop', slug: 'workshop' })
  const path = '/api/app/flows/' + id, base = '/api/public/flows/workshop'
  const draft = () => api(path + '/draft')
  for (const step of [{ kind: 'question', questionType: 'short_text', prompt: 'Notes', required: false }, ...examples]) {
    await api(path + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
  }
  const { steps, flow } = await draft()
  await api(path + '/publish', { expectedVersion: flow.draftVersion })
  const start = async (invitationToken?: string) => {
    const { sessionId, sessionToken, loadTime } = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
    return { sessionId, sessionToken, loadTime, invitationToken, idempotencyKey: randomUUID(),
      answers: [{ stepId: steps[0].id, value: 'Please pause my order' }, { stepId: steps[1].id, value: true }] }
  }
  return { path, base, start, webhookSecret, connect, fixtureKey }
}
