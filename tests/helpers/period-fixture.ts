import { createHmac, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { seconds } from '../../src/base/agent-door/conformance/crypto.mjs'

// Synthetic provider objects only. Every other outbound request is refused.
export const feb = Date.parse('2026-02-01T00:00:00Z') / 1000, day = 86400
type Item = { id: string; payment_intent: string; created: number; [key: string]: unknown }
export const charge = (i: number | string, t: number): Item => ({ id: 'ch_' + i, payment_intent: 'pi_' + i, paid: true, captured: true,
  amount_captured: 1900, amount: 1900, status: 'succeeded', created: t, currency: 'usd', livemode: false })
export const refund = (i: number | string, t: number): Item => ({ id: 're_' + i, charge: 'ch_' + i, payment_intent: 'pi_' + i,
  status: 'succeeded', amount: 400, created: t, currency: 'usd' })

export function network() {
  const x = { starts: [] as Array<{ id: string; ref: string }>, calls: [] as Array<{ kind: string; pos: number; n: number }>,
    unexpected: 0, charges: [] as Item[], refunds: [] as Item[], fault: '', lookups: 0,
    handler: async (_request: Request): Promise<Response> => new Response(null) }
  x.handler = async request => {
    const { origin, pathname: p, searchParams: q } = new URL(request.url)
    if (origin === 'https://api.stripe.com') {
      if (request.method === 'POST' && p === '/v1/checkout/sessions' && x.starts.length < 2) {
        const form = new URLSearchParams(await request.text()), id = 'cs_period_' + x.starts.length
        x.starts.push({ id, ref: form.get('client_reference_id')! })
        return Response.json({ id, livemode: false, status: 'open', payment_status: 'unpaid', expires_at: seconds() + 3600, url: 'https://checkout.stripe.com/c/pay/' + id })
      }
      if (request.method === 'GET') {
        // External refund webhook verification reads one intent and its charge.
        if (p === '/v1/refunds' && q.get('payment_intent') === 'pi_old_1') {
          x.lookups++
          return Response.json({ data: x.refunds.filter(r => r.payment_intent === 'pi_old_1'), has_more: false })
        }
        if (p === '/v1/charges/ch_old_1') {
          x.lookups++
          return Response.json({ id: 'ch_old_1', payment_intent: 'pi_old_1', amount_refunded: 400 })
        }
        if (['/v1/charges', '/v1/refunds'].includes(p) && q.get('limit') === '100' && q.has('created[gte]') && q.has('created[lt]')) {
          const kind = p.slice(4) as 'charges' | 'refunds', a = Number(q.get('created[gte]')), b = Number(q.get('created[lt]')), after = q.get('starting_after')
          const rows = x[kind].filter(r => r.created >= a && r.created < b).sort((r, s) => s.created - r.created)
          const pos = after ? rows.findIndex(r => r.id === after) + 1 : 0
          if (after && !pos) { x.unexpected++; return new Response(null, { status: 400 }) }
          const data = rows.slice(pos, pos + 100)
          x.calls.push({ kind, pos, n: data.length })
          if (pos && x.fault === 'fail') return new Response(null, { status: 503 })
          if (pos && x.fault === 'stalled') return Response.json({ data: [], has_more: true })
          if (pos && x.fault === 'repeat') return Response.json({ data: [...data, ...data], has_more: false })
          if (x.fault === 'missing') return Response.json({ data })
          if (x.fault === 'live' && kind === 'charges') return Response.json({ data: data.map(row => ({ ...row, livemode: true })), has_more: pos + data.length < rows.length })
          return Response.json({ data, has_more: pos + data.length < rows.length })
        }
      }
    }
    x.unexpected++
    return new Response(null, { status: 403 })
  }
  return x
}

export async function postEvent(door: { request: (path: string, init: RequestInit) => Promise<Response> }, secret: string, type: string, created: number, object: object) {
  const now = seconds()
  const body = JSON.stringify({ id: 'evt_' + randomUUID(), type, created, livemode: false, data: { object } })
  const sig = createHmac('sha256', secret).update(now + '.' + body).digest('hex')
  const r = await door.request('/api/public/payments/stripe', { method: 'POST', body, headers: {
    'Content-Type': 'application/json', 'Stripe-Signature': 't=' + now + ',v1=' + sig } })
  expect([r.status, (await r.json()).outcome]).toEqual([200, 'applied'])
}

/** Older fictional orders on one timestamp, seeded by SQL. No checkout calls. */
export async function history(db: D1Database, source: string, count: number) {
  await db.batch([
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?),
      old AS (SELECT 'old_'||i AS k,'2025-01-01T00:00:00.000Z' AS t FROM n)
      INSERT INTO responses(id,workspace_id,flow_id,revision_id,session_id,session_token_hash,idempotency_key,state,source,released_at,completed_at,created_at,updated_at)
      SELECT k,workspace_id,flow_id,revision_id,k,k,k,'released','direct',t,t,t,t FROM old CROSS JOIN responses WHERE id=?`).bind(count, source),
    db.prepare(`INSERT INTO response_payments(response_id,step_id,completion_step_id,provider,livemode,state,attempt,amount,currency,lines_json,
      checkout_session_id,payment_intent_id,provider_amount,total,state_changed_at,created_at,updated_at)
      SELECT r.id,p.step_id,p.completion_step_id,p.provider,p.livemode,'paid',1,p.amount,p.currency,p.lines_json,
      'cs_'||r.id,'pi_'||r.id,p.amount,p.amount,r.created_at,r.created_at,r.created_at
      FROM responses r CROSS JOIN response_payments p WHERE p.response_id=? AND r.id GLOB 'old_*'`).bind(source),
    db.prepare(`INSERT INTO checkout_attempts(response_id,attempt,livemode,session_id)
      SELECT response_id,1,livemode,checkout_session_id FROM response_payments WHERE response_id GLOB 'old_*'`),
    db.prepare(`INSERT INTO payment_movements(id,response_id,amount,occurred_at)
      SELECT 'capture:'||response_id||':1',response_id,amount,created_at FROM response_payments WHERE response_id GLOB 'old_*'`),
  ])
}
