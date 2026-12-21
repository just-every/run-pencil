// Test harness only: the loopback Stripe stand-in the e2e server's STRIPE_API_ORIGIN names (scripts/run-e2e-server.mjs).
// It serves the Checkout Session API Pencil calls and a hosted checkout page whose Pay button completes the session,
// sends Pencil the signed checkout.session.completed webhook Stripe would, and follows the success link. No live service.
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'

export const stripeFixture = { secretKey: 'rk_test_example2', webhookSecret: 'whsec_example_browser_signing_secret' }
type Session = { ach?:boolean; subscription?:string;invoice?:string; id: string; object: 'checkout.session'; url: string; amount_subtotal: number; total_details: { amount_discount: number; amount_tax: number }; amount_total: number; currency: 'usd'; status: 'open' | 'complete' | 'expired'; payment_status: 'paid' | 'unpaid'; payment_intent: string | null; expires_at: number; livemode: false; client_reference_id: string | null; metadata: Record<string, string>; success_url: string; cancel_url: string; lines: Array<{ name: string; amount: number; quantity: number }> }

export async function startStripeReceiver(pencilOrigin: string) {
  const port = Number(process.env.PENCIL_E2E_STRIPE_PORT ?? Number(process.env.PENCIL_E2E_PORT ?? '4173') + 4)
  const origin = `http://127.0.0.1:${port}`, sessions = new Map<string, Session>(), keys = new Map<string, string>(), webhooks: Array<{ status: number; body: string }> = []
  let checkoutOrigin = origin
  const html = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)
  const prices=new Map<string,{amount:number;name:string}>()
  const refunds: Array<{id: string; charge: string; payment_intent: string; amount: number; currency: string; status: string; created: number; metadata: {pencil_refund_attempt: string}}> = []
  const event=async(type:string,object:unknown)=>{
    const at=Math.floor(Date.now()/1000),payload=JSON.stringify({id:`evt_test_${crypto.randomUUID().replaceAll('-','')}`,type,created:at,livemode:false,data:{object}})
    const response=await fetch(`${pencilOrigin}/api/public/payments/stripe`,{method:'POST',body:payload,headers:{'content-type':'application/json','stripe-signature':`t=${at},v1=${createHmac('sha256',stripeFixture.webhookSecret).update(`${at}.${payload}`).digest('hex')}`}})
    if(!response.ok)throw new Error(`Webhook failed: ${response.status}`)
    return response.json()
  }
  const intentFor=(session:Session)=>session.payment_intent??(session.invoice?'synthetic-pencil-'+(Number(session.invoice.split('-').at(-1))+1000):null)
  const chargeFor = (session: Session) => `ch_test_${session.id.slice(8)}`
  const refundedFor = (intent: string) => refunds.filter(row => row.payment_intent === intent)
    .reduce((sum, row) => sum + row.amount, 0)
  const server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8'); request.on('data', chunk => { body += chunk })
    request.on('end', async () => {
      const url = new URL(request.url ?? '/', origin), json = (status: number, value: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      const hosted = /^\/pay\/(cs_test_\w+)(?:\/(complete|cancel))?$/.exec(url.pathname)
      if (hosted) {
        const session = sessions.get(hosted[1])
        if (!session) return response.writeHead(404).end()
        if (hosted[2] === 'cancel') return response.writeHead(303, { location: session.cancel_url }).end()
        if (hosted[2] === 'complete' && request.method === 'POST' && session.status === 'open') {
          Object.assign(session, { status: 'complete', payment_status: session.ach?'unpaid':'paid', payment_intent: session.subscription?null:`pi_test_${session.id.slice(8)}` })
          const { lines: _lines, ...object } = session, at = Math.floor(Date.now() / 1000)
          const checkoutEvent = JSON.stringify({ id: `evt_test_${crypto.randomUUID().replaceAll('-', '')}`, object: 'event', api_version: '2024-06-20', type: 'checkout.session.completed', created: at, livemode: false, data: { object } })
          const delivered = await fetch(`${pencilOrigin}/api/public/payments/stripe`, { method: 'POST', body: checkoutEvent, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${at},v1=${createHmac('sha256', stripeFixture.webhookSecret).update(`${at}.${checkoutEvent}`).digest('hex')}` } })
          webhooks.push({ status: delivered.status, body: await delivered.text() })
          if(session.subscription)await event('customer.subscription.created',{id:session.subscription,status:'active',metadata:session.metadata})
          return response.writeHead(303, { location: session.success_url }).end()
        }
        return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stripe test checkout</title></head>
<body style="font-family:system-ui;max-width:28rem;margin:2rem auto;padding:0 16px"><h1>Test checkout</h1><ul>${session.lines.map(line => `<li>${html(line.name)} × ${line.quantity}: $${(line.amount * line.quantity / 100).toFixed(2)}</li>`).join('')}</ul>
<p>Total <strong>$${(session.amount_total / 100).toFixed(2)}</strong></p><form method="post" action="/pay/${session.id}/complete"><button type="submit">Pay $${(session.amount_total / 100).toFixed(2)}</button></form><p><a href="/pay/${session.id}/cancel">Back</a></p></body></html>`)
      }
      if (url.pathname === '/__control/state') return json(200, { sessions: Object.fromEntries(sessions), webhooks })
      if (request.headers.authorization !== `Bearer ${stripeFixture.secretKey}`) return json(401, { error: { message: 'Invalid API Key provided.' } })
      const form = Object.fromEntries(new URLSearchParams(body)), expire = /^\/v1\/checkout\/sessions\/(cs_test_\w+)\/expire$/.exec(url.pathname)
      if(request.method==='GET' && ['/v1/charges','/v1/refunds'].includes(url.pathname)) {
        const now=Math.floor(Date.now()/1000), from=Number(url.searchParams.get('created[gte]')??0), to=Number(url.searchParams.get('created[lt]')??Infinity)
        // Stripe lists objects created inside the requested window, newest first.
        const data=(url.pathname==='/v1/charges'?[...sessions.values()].filter(row=>row.payment_status==='paid').map(row=>({id:chargeFor(row),amount:row.amount_total,amount_captured:row.amount_total,payment_intent:intentFor(row),paid:true,captured:true,status:'succeeded',currency:'usd',livemode:false,created:now})):refunds.filter(row => !url.searchParams.has('payment_intent') || row.payment_intent === url.searchParams.get('payment_intent')))
          .filter(row=>row.created>=from&&row.created<to).sort((a,b)=>b.created-a.created)
        return json(200,{data,has_more:false})
      }
      const charge = /^\/v1\/charges\/(ch_test_\w+)$/.exec(url.pathname)
      if (request.method === 'GET' && charge) {
        const session = [...sessions.values()].find(row => chargeFor(row) === charge[1])
        const intent = session && intentFor(session)
        if (!intent) return json(404, { error: { code: 'unknown-charge' } })
        return json(200, { id: charge[1], payment_intent: intent, amount_refunded: refundedFor(intent) })
      }
      if(request.method==='GET' && url.pathname.startsWith('/v1/invoices/')) {
        const session=[...sessions.values()].find(row=>row.invoice===decodeURIComponent(url.pathname.split('/').at(-1)!))
        if(!session)return json(404,{error:{code:'unknown-invoice'}})
        return json(200,{subscription:session.subscription,amount_paid:session.amount_total,currency:'usd',payment_intent:intentFor(session)})
      }
      if(request.method==='GET' && url.pathname.startsWith('/v1/prices/')) {
        const id=decodeURIComponent(url.pathname.split('/').at(-1)!)
        prices.set(id,{amount:4000,name:'Subscription'})
        return json(200,{id,active:true,currency:'usd',unit_amount:4000,recurring:{interval:id==='synthetic-pencil-2'?'year':'month',interval_count:1}})
      }
      if(request.method==='POST' && url.pathname==='/v1/prices') {
        const id=`synthetic-pencil-${1000+prices.size}`;prices.set(id,{amount:Number(form['custom_unit_amount[preset]']),name:form['product_data[name]']});return json(200,{id})
      }
      if(request.method==='POST' && url.pathname==='/v1/refunds') {
        const session=[...sessions.values()].find(row=>intentFor(row)===form.payment_intent), amount=Number(form.amount)
        const already = refundedFor(form.payment_intent)
        if(!session || amount<1 || !Number.isSafeInteger(amount) || already+amount>session.amount_total)return json(400,{error:{code:'invalid-refund'}})
        const total = already + amount
        const refund = {id: `re_test_${crypto.randomUUID().replaceAll('-', '')}`, charge: chargeFor(session), payment_intent: form.payment_intent, amount, currency: 'usd',
          status: 'succeeded', created: Math.floor(Date.now()/1000), metadata: {pencil_refund_attempt: form['metadata[pencil_refund_attempt]']}}
        refunds.push(refund)
        await event('charge.refunded',{id:refund.charge,payment_intent:form.payment_intent,amount_refunded:total,refunded:total===session.amount_total,payment_method_details:{type:'card',card:{last4:'4242'}}})
        return json(200,refund)
      }
      if (request.method === 'GET' && url.pathname === '/v1/checkout/sessions') return json(200, { object: 'list', data: [...sessions.values()].slice(0, 1) })
      if (expire) {
        const session = sessions.get(expire[1])
        if (!session || session.status !== 'open') return json(400, { error: { message: 'Only Checkout Sessions with a status of open can be expired.' } })
        session.status = 'expired'
        return json(200, session)
      }
      if (request.method === 'GET' && sessions.has(url.pathname.split('/').at(-1)!)) return json(200, sessions.get(url.pathname.split('/').at(-1)!))
      if (request.method !== 'POST' || url.pathname !== '/v1/checkout/sessions') return json(404, { error: { message: 'Unrecognized request URL.' } })
      const key = request.headers['idempotency-key'] as string | undefined
      if (key && keys.has(key)) return json(200, sessions.get(keys.get(key)!))
      const lines: Session['lines'] = []
      for (let index = 0; form[`line_items[${index}][quantity]`] !== undefined; index++) lines.push({ name: prices.get(form[`line_items[${index}][price]`])?.name??form[`line_items[${index}][price_data][product_data][name]`], amount: prices.get(form[`line_items[${index}][price]`])?.amount??Number(form[`line_items[${index}][price_data][unit_amount]`]), quantity: Number(form[`line_items[${index}][quantity]`]) })
      const id = `cs_test_${sessions.size + 1}${Math.random().toString(36).slice(2, 8)}`
      const session: Session = { ach:form['payment_method_types[1]']==='us_bank_account', ...(form.mode==='subscription'?{subscription:`synthetic-pencil-${sessions.size+100}`,invoice:`synthetic-pencil-${sessions.size+1000}`} : {}),id, object: 'checkout.session', url: `${checkoutOrigin}/pay/${id}`, amount_subtotal: lines.reduce((sum, line) => sum + line.amount * line.quantity, 0), total_details: { amount_discount: 0, amount_tax: 0 }, amount_total: lines.reduce((sum, line) => sum + line.amount * line.quantity, 0), currency: 'usd', status: 'open', payment_status: 'unpaid', payment_intent: null,
        expires_at: Math.floor(Date.now() / 1000) + 86_400, livemode: false, client_reference_id: form.client_reference_id ?? null, metadata: { pencil_response: form['metadata[pencil_response]'], pencil_attempt: form['metadata[pencil_attempt]'] }, success_url: form.success_url, cancel_url: form.cancel_url, lines }
      sessions.set(id, session)
      if (key) keys.set(key, id)
      return json(200, session)
    })
  })
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve))
  return { origin, sessions, webhooks, event, useStripeCheckoutOrigin() { checkoutOrigin = 'https://checkout.stripe.com' }, setCheckoutOrigin(value: string) { checkoutOrigin = value }, close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) }) }
}
