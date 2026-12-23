// One scripted person fills in a form now, at whatever hour the play has: node one.mjs ID SLUG [further-child-index]
import { appendFileSync, readFileSync } from 'node:fs'
import { door } from '../bin/door.mjs'
import { arrive, send } from './fill.mjs'
const run = process.env.RUN, [id, slug, index] = process.argv.slice(2)
let p = JSON.parse(readFileSync(run + '/cast.json', 'utf8')).events.find(e => e.id === id)
if (index) p = { ...p, id: id + '+', children: [p.children[Number(index)]], further: Number(index) > 0 }
const now = async () => (await door('now')).iso, seen = row => appendFileSync(run + '/people.jsonl', JSON.stringify(row) + '\n')
const at = await now(), v = await arrive(p, slug), row = { id: p.id, who: p.name, email: p.types ?? p.email, form: p.form, day: at.slice(5, 10), at, slug }
if (v.closed) { seen({ ...row, result: 'closed page', read: v.closed.message }); console.log(v.closed); process.exit() }
await new Promise(r => setTimeout(r, 6000))
const r = await send(p, v), sent = { ...row, sent: await now(), answers: r.answers, saw: r.saw, status: r.status, message: r.message, responseId: r.responseId, checkout: r.payment?.checkoutSessionId }
seen({ ...sent, result: r.status === 201 ? r.payment ? 'sent, on the card page' : 'sent' : 'refused' })
if (r.payment) { const paid = await door('pay', { id: r.payment.checkoutSessionId, email: p.email }); seen({ ...sent, at: await now(), result: paid.to ? 'paid' : 'could not pay: ' + paid.problem }) }
console.log(r.status, r.message ?? r.saw)
