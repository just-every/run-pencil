// The conductor: plays the people of each day at their hours, then opens the evening and waits until everybody is done.
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { door } from '../bin/door.mjs'
// The filler is read afresh each time, so that a question it cannot place is taught without a restart.
const filler = () => import('./fill.mjs?' + statSync(new URL('./fill.mjs', import.meta.url)).mtimeMs)
const arrive = async (...a) => (await filler()).arrive(...a), send = async (...a) => (await filler()).send(...a)
const run = process.env.RUN, cast = JSON.parse(readFileSync(run + '/cast.json', 'utf8')), at = f => run + '/' + f
const read = (f, or) => existsSync(at(f)) ? JSON.parse(readFileSync(at(f), 'utf8')) : or
const seen = row => appendFileSync(at('people.jsonl'), JSON.stringify(row) + '\n')
const sleep = ms => new Promise(r => setTimeout(r, ms)), iso = ms => new Date(ms).toISOString()
const evening = day => Date.parse(`2027-${day}T17:30:00${day >= '03-14' ? '-05:00' : '-06:00'}`)
const calendar = []; for (let d = new Date('2027-03-01T12:00:00Z'); iso(d) < '2027-04-03'; d = new Date(+d + 864e5)) calendar.push(iso(d).slice(5, 10))
const quiet = day => [0, 6].includes(new Date(`2027-${day}T12:00:00Z`).getUTCDay()) && day !== '03-27'
const stuck = async (why, check) => { writeFileSync(at('stuck.json'), JSON.stringify({ why, since: new Date().toISOString() })); console.log('STUCK', why); for (;;) { await sleep(3000); const ok = await check(); if (ok) { writeFileSync(at('stuck.json'), 'null'); return ok } } }
let clock = 0
const go = async time => { const ms = Math.max(Date.parse(time), clock); clock = ms; const now = Date.parse((await door('now')).iso); if (ms > now) await door('clock', { to: iso(ms) }) }
/** Which public address this person was told about. Kept by hand from what Dana posts. "not yet" sends them home until tomorrow. */
const slugOf = async p => { const key = p.form === 'camp' ? 'camp-' + p.children[0].group : p.form === 'rota' ? 'rota-' + p.shift : p.form; const find = () => { const f = read('forms.json', {}); return f[key] ?? f[p.form] }; return find() ?? await stuck('no address for ' + key, async () => find()) }
const open = new Map()
async function visit(p, form) {
  const began = await door('now'), row = { id: p.id, who: p.name, email: p.types ?? p.email, form: p.form, day: p.day, at: began.iso }
  const slug = form ?? await slugOf(p)
  if (slug === 'not yet') { seen({ ...row, result: 'the address was not there yet' }); return 'again' }
  const v = await arrive(p, slug)
  if (v.closed) {
    seen({ ...row, slug, result: 'closed page', read: v.closed.message })
    const wait = read('forms.json', {})['waiting-' + (p.children?.[0].group ?? p.shift ?? p.form)] ?? read('forms.json', {})['waiting-' + p.form]
    if (!form && wait && wait !== 'none') return visit(p, wait)
    return 'turned away'
  }
  return { ...v, row: { ...row, slug } }
}
async function finish(p, v) {
  const attempt = () => send(p, v).catch(error => /unmapped/.test(error.message) ? error : Promise.reject(error))
  let r = await attempt()
  if (r instanceof Error) r = await stuck(`${v.slug}: ${r.message}`, async () => { const again = await attempt(); return again instanceof Error ? null : again })
  const row = { ...v.row, sent: (await door('now')).iso, oneChildEach: r.oneChildEach, answers: r.answers, saw: r.saw, status: r.status, message: r.message, responseId: r.responseId, checkout: r.payment?.checkoutSessionId, ended: r.payment?.endedCheckout }
  seen({ ...row, result: r.status === 201 ? r.payment ? 'sent, on the card page' : 'sent' : 'refused' })
  return row
}
const settleUp = async (p, row) => {
  if (!row.checkout) return
  if (p.declined) { seen({ ...row, result: 'card declined', paid: await door('pay', { id: row.checkout, email: p.email, declined: true }) }); return }
  if (!p.pays && p.form === 'camp') return seen({ ...row, result: 'left the card page' })
  const paid = await door('pay', { id: row.checkout, email: p.email }); seen({ ...row, at: (await door('now')).iso, result: paid.to ? 'paid' : 'could not pay: ' + paid.problem })
}
const later = []
async function play(p) {
  await go(p.at); const now = Date.parse((await door('now')).iso)
  if (now > Date.parse(p.at)) p = { ...p, at: iso(now) }
  const v = await visit(p)
  if (v === 'again') { p.tries = (p.tries ?? 0) + 1; if (p.tries < 5) later.push(p); return }
  if (typeof v === 'string') return
  if (p.submitsAt) { await go(iso(Date.parse(p.at) + 120e3)); open.set(p.id, { p, v, when: p.submitsAt }); return }
  await go(iso(Date.parse(p.at) + (p.tooFast ? 1000 : 150e3)))
  const row = await finish(p, v)
  if (p.paysAt) { open.set(p.id, { p, row, when: p.paysAt }); return }
  await go(iso(Date.parse(p.at) + 240e3)); await settleUp(p, row)
  // A form that takes one child at a time: the next child of the family follows on the same evening.
  if (row.oneChildEach && p.children?.length > 1) await play({ ...p, id: p.id + '+', at: iso(Date.parse(p.at) + 360e3), children: p.children.slice(1), further: true })
}
let from = read('played.json', []).length
for (const day of calendar.slice(from)) {
  const events = [...later.splice(0).map(p => ({ ...p, at: iso(Date.parse(evening(day)) - 9 * 36e5 + (Date.parse(p.at) % 36e5)) })), ...cast.events.filter(e => e.day === day).map(p => ({ when: p.at, run: () => play(p) }))].map(e => e.run ? e : ({ when: e.at, run: () => play(e) }))
  for (const [id, o] of open) if (o.when.slice(5, 10) === day) events.push({ when: o.when, run: async () => { await go(o.when); open.delete(id); if (o.row) return settleUp(o.p, o.row); const row = await finish(o.p, o.v); await go(iso(Date.parse(o.when) + 120e3)); await settleUp(o.p, row) } })
  events.sort((a, b) => a.when.localeCompare(b.when))
  if (day === '03-01' ) { await door('phase', { day, phase: 'evening' }) } else {
    await door('phase', { day, phase: 'day' })
    for (const e of events) { try { await e.run() } catch (error) { console.log('EVENT', day, error.stack); appendFileSync(at('conductor-errors.jsonl'), JSON.stringify({ day, error: error.stack }) + '\n') } }
    await go(iso(evening(day)))
    await door('phase', { day, phase: quiet(day) ? 'weekend' : 'evening' })
  }
  clock = 0
  if (!quiet(day)) {
    if ((await door('now')).actors.fern !== 'waiting') await door('actor', { actor: 'fern', doing: 'working' })
    const cards = JSON.parse(readFileSync('/root/rig/play/neighbour-days.json', 'utf8'))
    await door('actor', { actor: 'dana', doing: 'evening' }); await door('actor', { actor: 'neighbours', doing: cards[day] ? 'evening' : 'done' })
    for (;;) { await sleep(1000); const { actors } = await door('now'); if (actors.dana === 'done' && actors.neighbours === 'done' && actors.fern === 'waiting' && !(await door('waiting', { actor: 'fern' }))) break }
  }
  writeFileSync(at('played.json'), JSON.stringify([...read('played.json', []), day])); console.log(new Date().toISOString(), 'played', day)
}
await door('phase', { day: 'end', phase: 'over' })
