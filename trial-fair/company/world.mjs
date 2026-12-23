// One invented association, its Pencil, its card company, its mail and its clock. Control door on :8700, the public web on :8443.
import { randomUUID, webcrypto } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { join } from 'node:path'
import { startWorker } from './worker.mjs'
import { cardCompany } from './stripe.mjs'
import { browsers } from './browser.mjs'
import { mailService } from './mail.mjs'

const run = process.env.RUN, build = process.env.BUILD ?? '/root/rig/build', PORT = Number(process.env.WEB ?? 8443), DOOR = Number(process.env.DOOR ?? 8700)
mkdirSync(run, { recursive: true })
const at = name => join(run, name), load = (name, value) => existsSync(at(name)) ? JSON.parse(readFileSync(at(name), 'utf8')) : value
const origin = 'https://signups.maplegrove.example.com', business = 'https://business.example.com', owner = 'dana@maplegrove.example.com'

// The clock. This process and the Worker read the same one.
const RealDate = Date, state = load('state.json', { clock: RealDate.parse('2027-03-01T17:30:00-06:00') })
let shift = state.clock - RealDate.now()
const now = () => RealDate.now() + shift
globalThis.Date = new Proxy(RealDate, { construct: (t, a, s) => Reflect.construct(t, a.length ? a : [now()], s), get: (t, k) => k === 'now' ? now : Reflect.get(t, k) })
const local = (ms = now()) => new RealDate(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const log = (who, what, detail) => appendFileSync(at('log.jsonl'), JSON.stringify({ at: new RealDate(now()).toISOString(), real: new RealDate().toISOString(), who, what, ...(detail && { detail }) }) + '\n')

const { createProtocol } = await import(process.env.REPO + '/src/base/agent-door/conformance/protocol.mjs')
const { signJws, seconds, accessToken } = await import(process.env.REPO + '/src/base/agent-door/conformance/crypto.mjs')
const surface = JSON.parse(readFileSync(join(build, 'agent-surface.json'), 'utf8'))

const keys = load('keys.json') ?? await (async () => {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  return { kid: randomUUID(), installation: randomUUID(), sub: randomUUID(), consent: randomUUID(), agentId: randomUUID(), session: randomUUID() + randomUUID(), setup: randomUUID() + randomUUID(), relay: randomUUID(),
    jwk: await webcrypto.subtle.exportKey('jwk', pair.privateKey), card: { secretKey: ['rk', 'live', randomUUID().replaceAll('-', '')].join('_'), webhookSecret: 'whsec_' + randomUUID().replaceAll('-', '') } }
})()
writeFileSync(at('keys.json'), JSON.stringify(keys))
const privateKey = await webcrypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']), { kty, crv, x, y } = keys.jwk
const signer = { privateKey, issuer: business, installationId: keys.installation, kid: keys.kid }

const book = load('card.json', {}), mail = mailService({ file: at('mail.jsonl'), now, log })
const card = cardCompany({ book, now, keys: keys.card, log, deliver: async (body, signature) => {
  const r = await app('/api/public/payments/stripe', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature, 'CF-Connecting-IP': '198.51.100.7' } })
  return { ok: r.status < 300, text: r.status + ' ' + r.text.slice(0, 200) }
} })
const { runtime, db, url } = await startWorker({ build, state: at('store'), bindings: {
  APP_ORIGIN: origin, APP_NAME: 'Sign-ups', SEED_ADMIN_EMAIL: owner, SESSION_SECRET: keys.session, SETUP_TOKEN: keys.setup,
  RER_OWNER_CLAIM_ISSUER: business, RER_OWNER_CLAIM_INSTALLATION_ID: keys.installation, RER_OWNER_CLAIM_APP_ORIGIN: origin,
  RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [keys.kid]: { kty, crv, x, y, kid: keys.kid, alg: 'ES256', use: 'sig' } }),
  MAIL_PROVIDER: 'rer', MAIL_FROM: 'Maple Grove Parents <maplegrove@relay.example.com>', MAIL_RELAY_URL: 'https://relay.example.com/api/managed-mail/send', MAIL_API_KEY: keys.relay,
  PENCIL_LOCAL_DEVELOPMENT: 'false', SEED_SAMPLE_DATA: 'false' },
  outbound: async request => {
    const host = new URL(request.url).host
    if (host === 'api.stripe.com') return card.api(request)
    if (host === 'relay.example.com') return mail.take(await request.json())
    log('edge', 'refused an unexpected request', { host }); return new Response(null, { status: 502 })
  } })

/** Raw HTTP to the Worker, so a browser's own headers arrive as it sent them. */
const target = new URL(url)
const forward = ({ method, path, headers, body }) => new Promise((resolve, reject) => {
  const request = http.request({ host: target.hostname, port: target.port, method, path, headers: { ...headers, host: new URL(origin).host, 'x-rig-clock': String(now()) } }, resolve)
  request.on('error', reject); request.end(body)
})
const collect = async stream => { const parts = []; for await (const part of stream) parts.push(part); return Buffer.concat(parts) }
async function app(path, { method = 'GET', headers = {}, body } = {}) {
  await door?.renewPolicy()
  const reply = await forward({ method, path, headers, body })
  return { status: reply.statusCode, headers: reply.headers, text: (await collect(reply)).toString() }
}

let door, serial = 0
const fetchDoor = async (address, init) => {
  const { pathname, search } = new URL(address), headers = { 'CF-Connecting-IP': '203.0.113.' + (++serial % 250), ...init.headers }
  const reply = await forward({ method: init.method ?? 'GET', path: pathname + search, headers, body: init.body }), body = await collect(reply), out = new Headers()
  for (const [name, value] of Object.entries(reply.headers)) if (!['transfer-encoding', 'content-encoding', 'content-length', 'connection'].includes(name)) for (const v of [value].flat()) out.append(name, v)
  return new Response([204, 304].includes(reply.statusCode) ? null : body, { status: reply.statusCode, headers: out })
}
const saved = load('door.json', null)
if (!saved) {
  const boot = await app('/auth/bootstrap', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.1' }, body: JSON.stringify({ token: keys.setup, displayName: 'Dana Whitfield' }) })
  if (boot.status !== 303) throw Error('The installation could not be claimed: ' + boot.status + boot.text)
  state.cookie = boot.headers['set-cookie'][0].split(';')[0]
}
door = createProtocol({ origin, fetch: fetchDoor, surface, business: 'maple-grove', consent: keys.consent, agentId: keys.agentId, signer, person: { email: owner, sub: keys.sub, cookie: state.cookie }, points: [], seq: saved?.seq ?? 0, revision: saved?.revision ?? 0 })
const settings = async rev => {
  const iat = seconds()
  const r = await door.personRequest('/api/rer/business-settings', { method: 'POST', body: JSON.stringify({ settings: await signJws(privateKey, keys.kid, 'rer-business-settings+jwt', { v: 1, iss: business, aud: origin, sub: keys.installation, business: 'maple-grove', email: owner, owner_id: keys.sub, jti: randomUUID(), iat, exp: iat + 300, rev, values: {}, logo: null, team: null }) }) })
  if (!r.ok) throw Error('Linking failed: ' + r.status + await r.text())
}
// What a careful owner would choose: reading and drafting are free; publishing, mail to people, money and deleting wait for a yes.
const policy = { schema: 'rer-agent-policy/1', catalogue: 'rer-agent-classes/1', rules: [{ id: 'ask-first', class: '*', do: 'approval', approver: ['sponsor'], wait: 'P7D' }, { id: 'daily-work', class: 'standard', do: 'autonomous' }, { id: 'reads', class: 'sensitive', do: 'autonomous' }], spend: { none: true } }
if (!saved) { await settings(1); await door.adopt(policy) } else { door.document = policy; await door.adopt(policy, { revision: saved.revision }) }
const keep = () => { state.clock = now(); writeFileSync(at('state.json'), JSON.stringify(state)); writeFileSync(at('card.json'), JSON.stringify(book)); writeFileSync(at('door.json'), JSON.stringify({ seq: door.seq, revision: door.revision })) }
keep()

const worker = await runtime.getWorker()
async function tick() { await door.renewPolicy(); await card.tick(); const r = await worker.scheduled({ scheduledTime: now(), cron: '* * * * *' }); if (r.outcome !== 'ok') log('schedule', 'failed', r); keep() }
/** The schedule runs through the time that passes: each minute for the first five, then every half hour. */
async function moveTo(target) {
  for (let i = 0; i < 5 && now() + 60_000 < target; i++) { shift += 60_000; await tick() }
  while (now() + 1_800_000 < target) { shift += 1_800_000; await tick() }
  if (target > now()) shift += target - now()
  await tick()
}
setInterval(() => tick().catch(error => log('schedule', 'error', { message: error.message })), 60_000)

// The owner's Business: one page with one button.
async function businessOpen() {
  const { ownerSigninDigest } = await import(process.env.REPO + '/node_modules/@runeditrun/rer/modules/operator-auth/owner-signin-grant.mjs').catch(() => import(process.env.REPO + '/src/base/operator-auth/owner-signin-grant.mjs'))
  const id = 'business_open:' + randomUUID(), token = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64url'), ms = now(), iat = seconds()
  await db.prepare('INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin) SELECT ?,?,o.id,o.version,?,?,?,? FROM oa_operators o JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=o.id').bind(id, await ownerSigninDigest(token), ms, ms + 60_000, business, origin).run()
  const signed = await signJws(privateKey, keys.kid, 'rer-business-open+jwt', { v: 1, iss: business, aud: origin, installationId: keys.installation, sub: keys.sub, jti: id, iat, exp: iat + 60 })
  return `<!doctype html><title>Opening</title><form method=post action="${origin}/auth/business-open"><input type=hidden name=token value="${token}"><input type=hidden name=signed value="${signed}"></form><script>document.forms[0].submit()</script>`
}
const ips = new Map(), ipOf = person => { if (!ips.has(person)) ips.set(person, `198.18.${Math.floor(ips.size / 250)}.${ips.size % 250 + 1}`); return ips.get(person) }
https.createServer({ key: readFileSync('/root/rig/tls.key'), cert: readFileSync('/root/rig/tls.crt') }, async (request, response) => {
  try {
    const host = request.headers.host.split(':')[0], body = await collect(request), html = (status, text) => { response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); response.end(text) }
    if (host === 'business.example.com') return html(200, request.url === '/open' ? await businessOpen() : `<!doctype html><meta name=viewport content="width=device-width"><title>Maple Grove</title><h1>Maple Grove Parents’ Association</h1><h2>Your tools</h2><p>Pencil (sign-ups) <a href="/open">Open Pencil</a></p>`)
    if (host === 'checkout.stripe.com') {
      const id = request.url.split('/').at(-1).split('?')[0]
      if (request.method !== 'POST') return html(200, card.page(id))
      const form = new URLSearchParams(body.toString()), done = await card.pay(id, form.get('email'), form.get('card').replaceAll(' ', '').endsWith('0002'))
      if (done.to) { response.writeHead(303, { location: done.to }); return response.end() }
      return html(200, card.page(id, done.problem))
    }
    if (host !== new URL(origin).host) return html(404, 'This site is not part of the play.')
    await door.renewPolicy()
    const { 'x-rig-person': person, 'accept-encoding': _, ...headers } = request.headers
    const reply = await forward({ method: request.method, path: request.url, headers: { ...headers, 'cf-connecting-ip': ipOf(person ?? 'x') }, body: body.length ? body : undefined })
    response.writeHead(reply.statusCode, reply.headers); reply.pipe(response)
  } catch (error) { log('web', 'error', { message: error.message }); response.writeHead(502); response.end('gateway') }
}).listen(PORT, '127.0.0.1')

const phones = await browsers({ dir: run, now, port: PORT, log, hosts: ['signups.maplegrove.example.com', 'business.example.com', 'checkout.stripe.com'] })
const chat = load('chat.json', []), actors = {} // actor -> what it is doing
const say = (from, to, text) => { chat.push({ n: chat.length + 1, at: new RealDate(now()).toISOString(), local: local(), from, to, text }); writeFileSync(at('chat.json'), JSON.stringify(chat, null, 1)); log('chat', from + ' to ' + to, { text }) }
const unread = actor => { const seen = state.seen ??= {}; const list = chat.filter(m => m.to === actor && m.n > (seen[actor] ?? 0)); if (list.length) { seen[actor] = list.at(-1).n; keep() } return list }

const jobs = {
  now: () => ({ iso: new RealDate(now()).toISOString(), local: local(), day: state.day ?? 0, phase: state.phase, actors }),
  async clock({ to, plus }) { const target = to ? RealDate.parse(to) : now() + plus; await moveTo(target); return jobs.now() },
  async jump({ to }) { shift += Math.max(0, RealDate.parse(to) - now()); return jobs.now() },
  tick: async () => { await tick(); return jobs.now() },
  phase({ day, phase }) { Object.assign(state, { day, phase }); keep(); return jobs.now() },
  actor({ actor, doing }) { actors[actor] = doing; return actors },
  say({ from, to, text }) { say(from, to, text); return { sent: true } },
  unread: ({ actor }) => unread(actor),
  waiting: ({ actor }) => chat.filter(m => m.to === actor && m.n > (state.seen?.[actor] ?? 0)).length,
  letter({ from, to, subject, text }) { const list = load('letters.json', []); list.push({ at: new RealDate(now()).toISOString(), from, to, subject, text }); writeFileSync(at('letters.json'), JSON.stringify(list, null, 1)); log('letter', from + ' to ' + to, { subject, text }); return { sent: true } },
  letters: () => load('letters.json', []),
  mail: ({ to }) => [...mail.box(to).map(l => ({ at: l.at, from: 'Maple Grove Parents <maplegrove@relay.example.com>', subject: l.subject, text: l.text, stopLink: l.listUnsubscribe })), ...load('letters.json', []).filter(l => l.to.toLowerCase() === to.toLowerCase())].sort((a, b) => a.at.localeCompare(b.at)),
  allmail: () => mail.all(),
  refuseMail: ({ to }) => { mail.refuse(to); return { ok: true } },
  phone: async ({ person, command, args = [] }) => ({ text: await phones.run(person, command, args) }),
  async mcp({ method = 'tools/call', params, scope }) {
    const began = RealDate.now(), token = await accessToken(door, { ...(scope && { scope }), act: { sub: keys.agentId, name: 'Fern', specialist: surface.specialist } })
    const { status, body } = await door.mcp(method, params, { token, track: false })
    const refusal = body.error ?? (body.result?.isError ? body.result.content : undefined), held = body.result?.resultType === 'input_required'
    log('agent', method === 'tools/call' ? params.name : method, { args: params?.arguments, status, held, ms: RealDate.now() - began, refusal, answer: method === 'tools/list' ? undefined : body.result?.structuredContent })
    return { status, body }
  },
  http: async ({ path, method, headers, body, person = 'x' }) => app(path, { method, headers: { 'CF-Connecting-IP': ipOf(person), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }),
  pay: ({ id, email, declined }) => card.pay(id, email, declined).then(r => { keep(); return r }),
  card: () => book,
  sql: async ({ sql, args = [] }) => (await db.prepare(sql).bind(...args).all()).results,
  keys: () => keys.card,
}
http.createServer(async (request, response) => {
  const name = request.url.slice(1), input = JSON.parse((await collect(request)).toString() || '{}')
  try { const out = await jobs[name](input); response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(out ?? null)) } catch (error) { log('rig', 'error', { name, message: error.stack }); response.writeHead(500); response.end(JSON.stringify({ rigError: error.message })) }
}).listen(DOOR, '127.0.0.1', () => console.log('ready', local()))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { keep(); await phones.close(); await runtime.dispose(); process.exit(0) })
