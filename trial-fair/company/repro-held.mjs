// A buyer is held as too fast, the form is published again, the owner opens Results. What does the owner see?
import { randomUUID } from 'node:crypto'
import { door } from './bin/door.mjs'
const origin = 'https://signups.maplegrove.example.com', H = { Origin: origin, 'Content-Type': 'application/json' }, key = () => randomUUID()
const phone = async (...a) => { const r = await door('phone', { person: 'dana', command: a[0], args: a.slice(1) }); return r.text }
const approve = async () => { await phone('open', origin + '/agents'); const s = await phone('read'); const id = /approvals\/([0-9a-f-]{36})/.exec(s)?.[1]; if (id) { await phone('open', origin + '/agents/approvals/' + id); console.log((await phone('tap', 'Approve')).slice(0, 80)) } }
const call = async (tool, args) => { for (let i = 0; i < 4; i++) { const { body } = await door('mcp', { params: { name: 'pencil.' + tool, arguments: args } }); const r = body.result; if (r?.resultType === 'input_required') { await approve(); continue } if (!r || r.isError) throw Error(tool + ' ' + JSON.stringify(body).slice(0, 600)); return r.structuredContent } throw Error('held ' + tool) }
await phone('open', 'https://business.example.com/'); await phone('tap', 'Open Pencil'); await phone('tap', 'Finish setup').catch(() => 0)
const { id: flowId } = await call('flows.create', { title: 'Camp', slug: 'camp', idempotency_key: key() })
let v = 0; const g = () => ({ flowId, expectedVersion: v, expected_revision: v, idempotency_key: key() })
for (const step of [{ kind: 'question', questionType: 'full_name', prompt: 'Your name', required: true }, { kind: 'question', questionType: 'phone', prompt: 'Your phone', required: true }, { kind: 'question', questionType: 'email', prompt: 'Your email', required: true }, { kind: 'completion', questionType: null, prompt: 'You are in', helperText: 'Another child? Sign up at https://signups.maplegrove.example.com/f/camp. Thank you.' }]) v = (await call('flows.add_step', { ...g(), step })).draftVersion
await call('flows.publish', { ...g() })
const { steps } = await call('flows.read', { flowId }), web = async (path, body) => JSON.parse((await door('http', { person: 'x', path, method: body ? 'POST' : 'GET', headers: H, body })).text)
const s = await web('/api/public/flows/camp/sessions', { source: 'direct', deviceClass: 'mobile' })
console.log(await web('/api/public/flows/camp/responses', { sessionId: s.sessionId, sessionToken: s.sessionToken, loadTime: s.loadTime, idempotencyKey: key(), answers: [{ stepId: steps[0].id, value: { given: 'Mei', family: 'Lin' } }, { stepId: steps[1].id, value: { number: '+13125550180' } }, { stepId: steps[2].id, value: 'mei.lin@example.com' }] }))
v = (await call('flows.read', { flowId })).flow?.draftVersion ?? v
v = (await call('flows.update_step', { ...g(), stepId: steps[0].id, prompt: 'Your full name', required: true })).draftVersion
await call('flows.publish', { ...g() })
const page = await phone('open', origin + `/app/flows/${flowId}/results`)
const lines = page.split('\n'); console.log(lines.filter(l => /uarantin|held|Held|earlier|wait|review|Mei|given|555|version/i.test(l)).join('\n'))
const all = await phone('pick', 'Published revision', 'All published revisions').catch(e => String(e)); console.log('--- all:', all.split('\n').filter(l => /uarantin|Held|wait|Mei/i.test(l)).join('\n'))
const show = await phone('tap', 'Show them').catch(e => String(e)); console.log('--- show:', show.split('\n').filter(l => /uarantin|Held|wait|Mei|555/i.test(l)).join('\n'))
