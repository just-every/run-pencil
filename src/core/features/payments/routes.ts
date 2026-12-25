import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { WorkerEnvironment } from '../../app/environment'
import { requireConnectionOwner } from '../../app/connection-owner'
import { requireSameOriginRequest } from '../auth'
import { NotFoundError, PencilError, RateLimitError } from '../../shared/errors'
import { supportCodePattern } from '../../shared/payments'
import { periodPattern } from '../../shared/payment-period'
import { flowSlug, validateInput } from '../../shared/validation'

function failure(context: Context<WorkerEnvironment>, error: unknown) {
  if (error instanceof PencilError) return context.json({ error: error.code, message: error.message }, error instanceof RateLimitError ? 429 : error.code === 'NOT_FOUND' ? 404 : 400)
  throw error
}

export function registerPaymentRoutes(app: Hono<WorkerEnvironment>) {
  const states=z.enum(['pending','processing','paid','failed','expired','cancelled','partially_refunded','refunded'])
  app.post('/api/app/payments/support', validateInput('json', z.strictObject({
    supportCode: z.string().regex(supportCodePattern),
  })), async c => {
    requireSameOriginRequest(c.req.raw)
    c.header('Cache-Control', 'no-store')
    const { workspaceId, operatorId } = c.get('operatorSession')
    return c.json(await c.get('services').payments.support(workspaceId, operatorId, c.req.valid('json').supportCode))
  })
  app.get('/api/app/payments',validateInput('query',z.object({state:states.optional(),format:z.enum(['json','csv']).optional()})),async c=>{
    const {state,format}=c.req.valid('query')
    const rows=await c.get('services').payments.ledger(c.get('operatorSession').workspaceId,state)
    if(format==='csv') {
      const cell=(value:unknown)=>'"'+String(value??'').replaceAll('"','""')+'"'
      const columns=['responseId','provider','id','state','amount','total','refundedAmount','methodType','methodLast4','subscriptionStatus','at'] as const
      return c.body([columns.join(','),...rows.map(row=>columns.map(key=>cell(row[key])).join(','))].join('\r\n'),200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="payments.csv"'})
    }
    return c.json({payments:rows,openPlaces:(await c.get('services').payments.openPlaces(c.get('operatorSession').workspaceId)).places})
  })
  // PAY-005 recorded money for a form, or one publication of it, by mode and UTC day or month.
  // Positions stay sealed in the request body, never in a URL.
  app.post('/api/app/payments/period', validateInput('json', z.strictObject({
    selection: z.strictObject({ flowId: z.string().min(1).max(64), revisionId: z.string().min(1).max(64).optional(),
      period: z.string().regex(periodPattern), mode: z.enum(['test', 'live']) }),
    continuation: z.string().min(1).max(16000).optional(),
  })), async c => {
    requireSameOriginRequest(c.req.raw)
    c.header('Cache-Control', 'no-store')
    const { workspaceId, operatorId } = c.get('operatorSession'), { selection, continuation } = c.req.valid('json')
    return c.json(await c.get('services').payments.period({ workspaceId, principal: 'native:' + operatorId, selection, continuation, rows: true }))
  })
  app.post('/api/app/payments/:responseId/refund',validateInput('json',z.object({amount:z.number().int().positive(),confirm:z.literal(true)}).strict()),async c=>{
    await requireConnectionOwner(c)
    return c.json(await c.get('services').payments.refund(c.get('operatorSession').workspaceId,c.req.param('responseId'),c.req.valid('json').amount))
  })
  // Asks Stripe about one order whose checkout is long over, and with `offerAgain` gives up its place while Stripe says nothing.
  app.post('/api/app/payments/:responseId/place',validateInput('json',z.strictObject({offerAgain:z.boolean()})),async c=>{
    await requireConnectionOwner(c)
    const { workspaceId, operatorId } = c.get('operatorSession')
    return c.json(await c.get('services').payments.settlePlace({ workspaceId, operatorId, order: c.req.param('responseId'), offerAgain: c.req.valid('json').offerAgain }))
  })
  app.post('/api/app/payments/reconcile',validateInput('json',z.object({period:z.string().max(10)}).strict()),async c=>{
    await requireConnectionOwner(c)
    c.header('Cache-Control', 'no-store')
    return c.json(await c.get('services').payments.reconcile(c.get('operatorSession').workspaceId,c.req.valid('json').period))
  })
  // Stripe's webhook. The raw body is verified against the saved signing secret before it is parsed; a forged or stale
  // event changes nothing, and an event is applied once by its ID.
  app.post('/api/public/payments/stripe', async context => {
    const result = await context.get('services').payments.webhook(await context.req.text(), context.req.header('Stripe-Signature'))
    return context.json({ received: result.status === 200, outcome: result.outcome }, result.status)
  })
  const slug = z.object({ slug: flowSlug })
  const token = z.string().regex(/^[a-f0-9]{64}$/)
  app.use('/api/public/flows/:slug/payments/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    c.header('Referrer-Policy', 'no-referrer')
    await next()
  })
  // Only the exact return capability or a currently redeemable checkout
  // reminder may end it. Neither the request nor the result carries answers.
  app.post('/api/public/flows/:slug/payments/end', validateInput('param', slug),
    validateInput('json', z.strictObject({ kind: z.enum(['return', 'reminder']), token })), async c => {
      try {
        requireSameOriginRequest(c.req.raw)
        const { responses, payments, resumeReminders } = c.get('services')
        await responses.enforcePublicRequestRateLimit({ clientAddress: c.req.header('CF-Connecting-IP'), scope: 'submission' })
        const name = c.req.param('slug'), input = c.req.valid('json')
        if (input.kind === 'return') return c.json(await payments.endCheckout(await responses.payments.returnPayment(name, input.token)))
        const proof = (await resumeReminders.redeem(name, input.token))?.checkout
        const payment = proof && await payments.forResponse(proof.responseId)
        if (!proof || !payment || payment.attempt !== proof.attempt) throw new NotFoundError('This checkout link is unavailable. Do not pay again. Check with the business.')
        return c.json(await payments.endCheckout(payment, proof.guard))
      } catch (error) { return failure(c, error) }
    })
  // The respondent's return from Stripe Checkout, carrying the attempt's own return key.
  app.post('/api/public/flows/:slug/payments/return', validateInput('param', slug), validateInput('json', z.object({ token, outcome: z.enum(['success', 'cancel']) }).strict()), async context => {
    try {
      await context.get('services').responses.enforcePublicRequestRateLimit({ clientAddress: context.req.header('CF-Connecting-IP'), scope: 'session' })
      return context.json(await context.get('services').responses.payments.returnFromCheckout({ slug: context.req.param('slug'), ...context.req.valid('json') }))
    } catch (error) { return failure(context, error) }
  })
}
