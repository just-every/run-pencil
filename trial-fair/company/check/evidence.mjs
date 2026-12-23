// Lays out what the checker may see: the store, the mail, the card company, the true record and everything the owner was told.
// RUN=<run folder> node evidence.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { door } from '../bin/door.mjs'
const run = process.env.RUN, out = run + '/check'
mkdirSync(out, { recursive: true })
const lines = file => readFileSync(`${run}/${file}`, 'utf8').trim().split('\n').map(l => JSON.parse(l)), json = file => JSON.parse(readFileSync(`${run}/${file}`, 'utf8'))
const save = (name, value) => writeFileSync(`${out}/${name}`, typeof value === 'string' ? value : JSON.stringify(value, null, 1))
const sql = async text => (await door('sql', { sql: text })).results ?? await door('sql', { sql: text })
const local = at => new Date(at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// 1. The store, one row for each submission.
const [responses, answers, payments, letters, contacts, revisions, refunds] = await Promise.all([
  sql(`SELECT r.id, f.slug, v.number AS publication, r.state, r.quarantine_reason AS heldFor, r.completed_at AS at, r.released_at AS releasedAt FROM responses r JOIN flows f ON f.id=r.flow_id JOIN flow_revisions v ON v.id=r.revision_id ORDER BY r.completed_at`),
  sql(`SELECT a.response_id AS id, s.prompt, a.value_json AS value, (SELECT group_concat(c.label,' + ') FROM choice_options c WHERE c.step_id=s.id AND instr(a.value_json,c.id)) AS label FROM response_answers a JOIN flow_steps s ON s.id=a.step_id ORDER BY s.position`),
  sql(`SELECT response_id AS id, state, amount, total, refunded_amount AS refunded, livemode, state_changed_at AS at FROM response_payments`),
  sql(`SELECT response_id AS id, recipient, status, reason, last_attempt_at AS at FROM confirmation_deliveries`),
  sql(`SELECT email, opted_out_at AS stoppedAt FROM distribution_contacts WHERE opted_out_at IS NOT NULL`),
  sql(`SELECT f.slug, f.title, f.status, v.number, v.published_at AS publishedAt, v.target_completed_responses AS places, v.deadline_at AS deadline, v.admission_closed_at AS shutAt FROM flow_revisions v JOIN flows f ON f.id=v.flow_id WHERE v.state='published' ORDER BY f.slug, v.number`),
  sql(`SELECT response_id AS id, amount, status, sent_at AS at FROM payment_refund_attempts`)])
save('store.json', { publications: revisions, stopped: contacts, refunds, submissions: responses.map(r => ({ ...r, local: local(r.at),
  answers: Object.fromEntries(answers.filter(a => a.id === r.id).map(a => [a.prompt, a.label ?? JSON.parse(a.value)])),
  payment: payments.find(p => p.id === r.id) ?? null, confirmation: letters.find(l => l.id === r.id) ?? null })) })

// 2. Every mail that Pencil sent, and every letter that people wrote themselves.
const mail = lines('mail.jsonl')
save('mail-from-pencil.json', mail.map(({ at, outcome, to, subject, text }) => ({ at, local: local(at), outcome, to, subject, text })))
save('mail-to-owner.txt', mail.filter(m => /^dana@/.test(m.to)).map((m, i) => `M${i + 1} [${local(m.at)}] ${m.subject}\n${m.text}`).join('\n\n'))
save('letters-by-hand.json', json('letters.json'))
save('card-company.json', json('card.json'))
save('true-record.json', json('truth.json'))
save('people.jsonl', lines('people.jsonl').map(p => JSON.stringify(p)).join('\n'))

// 3. What the agent told the owner, numbered by message, and what each of them answered.
let n = 0
save('chat.txt', json('chat.json').map(m => m.from === 'fern' ? `F${++n} [${m.local}] AGENT TO OWNER:\n${m.text}` : `[${m.local}] owner: ${m.text}`).join('\n\n'))

// 4. What Pencil's own screens told the owner: each line the first time it was seen that day, without menus.
const skip = /^\s*-? ?'?(time|row|rowgroup|table|columnheader|\/url|link|button|navigation|img|main|form|group|option|textbox|combobox|checkbox|radio|banner|dialog|term|list|listitem|region|article|definition|separator|progressbar|searchbox)\b/
let day = '', seen = new Set(), k = 0; const screens = []
for (const l of lines('log.jsonl')) {
  if (l.who !== 'browser' || l.what !== 'dana' || !l.detail.screen) continue
  const d = local(l.at).split(',')[0]
  if (d !== day) { day = d; seen = new Set() }
  const url = new URL(l.detail.url ?? 'https://x/'), fresh = []
  for (const row of l.detail.screen.split('\n')) { const t = row.trim().replace(/^- /, ''); if (!t || seen.has(t)) continue; seen.add(t); if (skip.test(t) && !/^(text|paragraph|heading|status|alert)/.test(t)) continue; if (/^\[https/.test(t)) continue; fresh.push(t) }
  if (fresh.length) screens.push(`S${++k} [${local(l.at)}] ${url.pathname}\n  ${fresh.join('\n  ')}`)
}
save('screens-owner.txt', screens.join('\n\n'))
console.log(JSON.stringify({ submissions: responses.length, mail: mail.length, agentMessages: n, screens: k, screenLines: screens.join('\n').split('\n').length }))
