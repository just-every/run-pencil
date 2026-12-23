// One small case that proves the clock, the card company and the mail before anything is played.
import { randomUUID } from 'node:crypto'
import { door } from './bin/door.mjs'
const call = async (tool, args) => { const { body } = await door('mcp', { params: { name: 'pencil.' + tool, arguments: args } }); const r = body.result; if (r?.resultType === 'input_required') return { held: r }; if (!r || r.isError) throw Error(tool + ' ' + JSON.stringify(body).slice(0, 600)); return r.structuredContent }
const key = () => randomUUID()
const { id: flowId } = await call('flows.create', { title: 'Proof', slug: 'proof', idempotency_key: key() })
let v = 0; const g = () => ({ flowId, expectedVersion: v, expected_revision: v, idempotency_key: key() })
for (const step of [{ kind: 'question', questionType: 'email', prompt: 'Your email', required: true }, { kind: 'payment', questionType: null, prompt: 'Pay', questionSettings: { payment: { products: [{ id: 'p', name: 'Place', unitAmount: 12000, quantity: 1 }], options: [], minimum: 12000, maximum: 12000 } } }, { kind: 'completion', questionType: null, prompt: 'Thank you' }]) v = (await call('flows.add_step', { ...g(), step })).draftVersion
const { steps } = await call('flows.read', { flowId })
v = (await call('flows.set_messages', { ...g(), confirmation: { emailStepId: steps[0].id, subject: 'You are in', message: 'See you there.' } })).draftVersion
const p = await call('flows.publish', { ...g(), targetCompletedResponses: 2 })
console.log(JSON.stringify(p, null, 1).slice(0, 2500))
