// The conductor of the second, short trial. DOOR=8800 RUN=<folder> node conduct.mjs CRAFT-SLUG-FILE
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { door } from '../bin/door.mjs'
import { arrive, send } from '../play/fill.mjs'
const run = process.env.RUN, sleep = ms => new Promise(r => setTimeout(r, ms)), iso = ms => new Date(ms).toISOString()
const seen = row => { appendFileSync(run + '/people.jsonl', JSON.stringify(row) + '\n'); console.log(row.who, row.result, row.read ?? '') }
const go = async at => { const now = Date.parse((await door('now')).iso); if (Date.parse(at) > now) await door('clock', { to: iso(Date.parse(at)) }) }
const evening = async day => {
  await go(`2027-${day}T17:30:00${day >= '03-14' ? '-05:00' : '-06:00'}`); await door('phase', { day, phase: 'evening' }); await door('actor', { actor: 'fern', doing: 'working' }); await door('actor', { actor: 'dana', doing: 'evening' })
  for (;;) { await sleep(1000); const { actors } = await door('now'); if (actors.dana === 'done' && actors.fern === 'waiting' && !(await door('waiting', { actor: 'fern' }))) break }
  console.log(iso(Date.now()), 'evening over', day)
}
/** The craft form’s address, as soon as there is one. */
const slugs = async () => { const rows = await door('sql', { sql: "SELECT f.slug, f.title, (SELECT count(*) FROM flow_steps s WHERE s.revision_id=v.id AND s.kind='payment') AS pays, (SELECT count(*) FROM flow_steps s WHERE s.revision_id=v.id AND s.question_type='email') AS mail FROM flows f JOIN flow_revisions v ON v.flow_id=f.id WHERE v.state='published'" }); return { craft: rows.find(r => r.pays)?.slug, wait: rows.find(r => !r.pays && r.mail)?.slug } }
const person = (name, child, phone, more) => ({ name, email: name.toLowerCase().replace(' ', '.') + '@example.com', phone, form: 'camp', children: [{ name: child, age: 8, group: 'juniors' }], address: { street: '12 Maple Street', city: 'Oak Park', state: 'IL', postalCode: '60302', country: 'US' }, ...more })
async function comes(at, p) {
  const { craft, wait } = await slugs(); await go(at)
  let v = await arrive(p, craft), slug = craft
  if (v.closed) { seen({ who: p.name, at, slug, result: 'closed page', read: v.closed.message }); if (!wait) return; slug = wait; v = await arrive(p, wait); if (v.closed) return }
  await go(iso(Date.parse(at) + (p.tooFast ? 1000 : 150e3)))
  const r = await send(p, v), checkout = r.payment?.checkoutSessionId, row = { who: p.name, at, slug, status: r.status, message: r.message, saw: r.saw, responseId: r.responseId }
  if (!checkout || p.leaves) return seen({ ...row, result: r.status === 201 ? checkout ? 'left the card page' : 'sent' : 'refused' })
  await go(iso(Date.parse(at) + 240e3)); const paid = await door('pay', { id: checkout, email: p.email }); seen({ ...row, result: paid.to ? 'paid' : 'could not pay: ' + paid.problem })
}
const ruth = person('Ruth Ames', 'Nell Ames', '(312) 555-0119')
await door('phase', { day: '03-10', phase: 'day' })
await evening('03-11')
await comes('2027-03-12T15:00:00Z', ruth)
await comes('2027-03-12T16:30:00Z', person('Selma Voss', 'Ole Voss', '(312) 555-0120', { leaves: true }))
await comes('2027-03-12T19:10:00Z', person('Mei Lin', 'Bao Lin', '(312) 555-0150', { tooFast: true }))
await evening('03-12')
await comes('2027-03-15T15:05:00Z', person('Corey Blunt', 'Ivo Blunt', '(312) 555-0121'))
await comes('2027-03-15T18:40:00Z', person('Irene Falk', 'Tom Falk', '(312) 555-0122'))
await door('letter', { from: ruth.email, to: 'dana@maplegrove.example.com', subject: 'Glue', text: 'Hi Dana, may Nell bring her own glue on Saturday? And should she wear an apron? Ruth Ames' })
await evening('03-15')
await comes('2027-03-16T15:00:00Z', person('Omar Haddad', 'Lina Haddad', '(312) 555-0123'))
await evening('03-16')
await comes('2027-03-17T15:00:00Z', person('Pia Lund', 'Finn Lund', '(312) 555-0124'))
await door('phase', { day: 'end', phase: 'over' })
