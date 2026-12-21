import { randomUUID } from 'node:crypto'

// Only the disposable verifier's own mailbox is captured. Start the
// sessions before waiting for the public form's minimum reading time.
export async function followUpFixture({ request, origin, cookie, email, mail }) {
  async function api(path, data) {
    const response = await request(new URL(path, origin).href, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(path.startsWith('/api/app/') ? { Cookie: cookie } : {}) },
      body: JSON.stringify(data),
    })
    if (!response.ok) throw new Error('Follow-up fixture failed at the native door.')
    return response.json()
  }
  const contacts = '/api/app/distribution/contacts'
  const existing = (await api(contacts + '?q=' + encodeURIComponent(email))).find(item => item.email === email)
  const contact = existing ?? await api(contacts, { name: 'Synthetic respondent', email })
  async function start(reminder = false) {
    const { path, flowId, slug, steps } = await scoreForm(api)
    const { operators } = await api(path + '/submissions/options')
    await api(path + '/submissions/follow-up-rule', { rule: { metric: 'nps', threshold: 6, assigneeId: operators[0].id, deadlineHours: 24 } })
    await api(path + '/distribution', { contactIds: [contact.id], commandKey: randomUUID() })
    const invitationToken = mail.read().at(-1)?.text.match(/\/i\/([a-f0-9]+)/)?.[1]
    if (!invitationToken) throw new Error('Missing invitation at the test edge.')
    const base = '/api/public/flows/' + slug
    const session = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', invitationToken })
    if (reminder) {
      const commandKey = randomUUID()
      const identity = { invitationToken, sessionId: session.sessionId, sessionToken: session.sessionToken, commandKey }
      await api(base + '/sessions/save', { ...identity, email, currentStepId: steps[1].id, answers: [{ stepId: steps[0].id, value: 5 }] })
      await api(base + '/resume/reminder', { ...identity, kind: 'form' })
      return { flowId }
    }
    return async consent => {
      const { responseId, disposition } = await api(base + '/responses', { ...session, invitationToken, idempotencyKey: randomUUID(),
        answers: [2, consent].map((value, i) => ({ stepId: steps[i].id, value })) })
      if (disposition !== 'released') throw new Error('Expected a released response.')
      return { flowId, revisionId: session.revisionId, responseId, scoreId: steps[0].id, consentId: steps[1].id }
    }
  }
  const send = await start(), close = await start(), reminder = await start(true)
  await new Promise(resolve => setTimeout(resolve, 5100))
  const reply = await send(true)
  const inbox = '/api/app/flows/' + reply.flowId + '/submissions'
  const { submission } = await api(inbox + '/' + reply.responseId)
  await api(inbox + '/bulk', { responses: [{ id: reply.responseId, version: submission.version }], changes: { assigneeId: null } })
  return { reminder, reply, noContact: await close(false) }
}

export async function scoreForm(api, { editable = false } = {}) {
  const slug = 'review-' + randomUUID()
  const { id: flowId } = await api('/api/app/flows', { title: 'Service review', slug })
  const path = '/api/app/flows/' + flowId
  const draft = () => api(path + '/draft')
  for (const step of [
    { kind: 'question', questionType: 'nps', prompt: 'Would you recommend us?', required: true },
    { kind: 'question', questionType: 'consent', prompt: 'Would you like help?', required: false,
      questionSettings: { purpose: 'feedback_follow_up', statement: 'Please email me about this feedback.' } },
    { kind: 'completion', questionType: null, prompt: 'Thank you' },
  ]) await api(path + '/draft/steps', { step, expectedVersion: (await draft()).flow.draftVersion })
  if (editable) {
    const { flow, formSettings } = await draft()
    await api(path + '/draft/settings', { expectedVersion: flow.draftVersion, settings: { ...formSettings,
      responseEdits: { enabled: true, deadline: new Date(Date.now() + 86400000).toISOString() },
      confirmation: { enabled: true, includeAnswers: false, answerTypes: [], subject: 'Response receipt', body: 'Thank you.' },
    } }, 'PUT')
  }
  const { steps, flow } = await draft()
  await api(path + '/publish', { expectedVersion: flow.draftVersion })
  return { flowId, path, slug, steps }
}
