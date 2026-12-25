import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken } from '../src/base/agent-door/conformance/crypto.mjs'
import { errorCode } from '../src/base/agent-door/conformance/protocol.mjs'
import { signedWorker } from './helpers/signed-worker'
import { orderForm, placeOrders } from './agent-door/order-fixture.mjs'
import stripe from './agent-door/stripe-network.mjs'

type Event = { id: string; kind: string; at: string; waits: boolean; open: { tool: string; args: Record<string, string> } }

contract(['LEDG-001', 'PAY-001'], 'one read says that people outside signed up or paid and which of them wait, without a word about them', async () => {
  const worker = await signedWorker(stripe.fetch)
  try {
    const { api, door } = worker, since = new Date(Date.now() - 60_000).toISOString()
    const db = await worker.runtime.getD1Database('DB')
    const call = async (name: string, args: object, scope: string) => door.tool(name, args, { token: await accessToken(door, { scope }) })
    const read = async (from = since): Promise<Event[]> => {
      const answer = await call('pencil.outside.list', { since: from }, 'events:read')
      expect(errorCode(answer)).toBeNull()
      return answer.result.structuredContent.events
    }
    const form = async (title: string, asks: boolean) => {
      const slug = title.toLowerCase() + '-' + randomUUID(), { id } = await api('/api/app/flows', { title, slug })
      const draft = () => api(`/api/app/flows/${id}/draft`)
      for (const step of [{ kind: 'question', questionType: asks ? 'email' : 'short_text', prompt: 'You?', required: true }, { kind: 'completion', questionType: null, prompt: 'Thank you' }]) {
        await api(`/api/app/flows/${id}/draft/steps`, { step, expectedVersion: (await draft()).flow.draftVersion })
      }
      const { steps, flow } = await draft()
      await api(`/api/app/flows/${id}/publish`, { expectedVersion: flow.draftVersion })
      return { id, submit: async (value: string, wait = 5100) => {
        const base = '/api/public/flows/' + slug, session = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop' })
        await new Promise(resolve => setTimeout(resolve, wait))
        return (await api(base + '/responses', { ...session, idempotencyKey: randomUUID(), answers: [{ stepId: steps[0].id, value }] })).responseId as string
      } }
    }
    const [course, survey, shop] = [await form('Course', true), await form('Survey', false), await orderForm(api)]
    // The survey asks nobody's address, the owner tried their own form, and Ed was so quick that Pencil holds him aside.
    const [mia, , , , [paid, unpaid]] = await Promise.all([course.submit('mia@guest.example'), survey.submit('Fine'), course.submit(worker.email), course.submit('ed@guest.example', 0),
      placeOrders(api, door.request, shop, [{ email: 'priya@buyer.example', seats: 1 }, { email: 'aria@buyer.example', seats: 1, paid: false }])])
    const events = await read()
    expect(events.map(({ id, kind, waits, open }) => [id, kind, waits, open.tool, open.args.flowId])).toEqual([[mia, 'signed_up', true, 'pencil.flows.sign_ups', course.id]])
    const opened = await call(events[0].open.tool, events[0].open.args, 'pencil.signups.read')
    expect(opened.result.structuredContent.items.map((item: { responseId: string }) => item.responseId)).toContain(mia)
    // Stripe's test mode sells nothing. The same two orders in live mode: one is paid, one only signed up.
    await db.prepare('UPDATE response_payments SET livemode=1').run()
    const live = await read()
    expect(live.map(event => [event.kind, event.waits]).sort()).toEqual([['paid', true], ['signed_up', false], ['signed_up', true]])
    expect(live.find(event => event.kind === 'signed_up' && !event.waits)!.id).toBe(unpaid.order)
    expect(live.find(event => event.kind === 'paid')!.id).not.toBe(paid.order)
    // Pencil holds the paid order for review. Its buyer waits all the more, and the read it opens says that a paid one is held.
    const state = (sql: string) => db.prepare(`UPDATE responses SET ${sql} WHERE id=?`).bind(paid.order).run()
    await state("state='quarantined',released_at=NULL")
    const held = (await read()).find(event => event.kind === 'paid')!
    expect(held).toMatchObject({ id: live.find(event => event.kind === 'paid')!.id, waits: true })
    expect((await call(held.open.tool, held.open.args, 'pencil.signups.read pencil.payments.read')).result.structuredContent).toMatchObject({ heldPaid: 1 })
    await state("state='released',released_at=completed_at")
    expect(JSON.stringify(live)).not.toMatch(/guest|buyer|Fine/)
    // Lena stops our mail herself. A long stop list the team brings in right after does not hide that.
    const lena = await api('/api/app/distribution/contacts', { name: 'Lena', email: 'lena@guest.example' })
    await api(`/api/app/flows/${course.id}/distribution`, { contactIds: [lena.id], commandKey: 'invite-lena-to-the-course' })
    const { token } = await db.prepare('SELECT opt_out_token AS token FROM invitation_participants WHERE contact_id=?').bind(lena.id).first()
    expect((await door.request('/api/public/optout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })).status).toBe(204)
    await api('/api/app/distribution/contacts/import', { csv: 'name,email,opted_out\n' + Array.from({ length: 150 }, (_, i) => `,old-${i}@list.example,yes`).join('\n'), commit: true })
    expect((await read()).filter(event => event.kind === 'asked_to_stop').map(({ waits, open }) => [waits, open.args.flowId])).toEqual([[false, course.id]])
    expect((await call('pencil.outside.list', { since }, 'pencil.flows.read')).status).toBe(403)
  } finally { await worker.runtime.dispose() }
}, 60_000)
