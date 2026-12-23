// How the agent worked: calls, refusals, what waited for a person, minutes at the clock on the wall.
import { readFileSync, writeFileSync } from 'node:fs'
const run = process.env.RUN, log = readFileSync(run + '/log.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l))
const calls = log.filter(l => l.who === 'agent'), text = l => JSON.stringify(l.detail?.answer ?? l.detail ?? '') ?? ''
const refused = calls.filter(l => (l.detail?.status ?? 200) >= 400 || /"(error|refusal)":/.test(text(l).slice(0, 600)) || /"code":"[A-Z_a-z]+"/.test(text(l).slice(0, 500)))
const count = (rows, key) => Object.fromEntries(Object.entries(rows.reduce((all, row) => ({ ...all, [key(row)]: (all[key(row)] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]))
let minutes = 0; for (let i = 1; i < calls.length; i++) { const gap = Date.parse(calls[i].real) - Date.parse(calls[i - 1].real); if (gap < 90_000) minutes += gap / 60_000 }
const dana = log.filter(l => l.who === 'browser' && l.what === 'dana')
const result = { calls: calls.length, minutesAtWork: Math.round(minutes), byTool: count(calls, l => l.what), heldForAPerson: calls.filter(l => l.detail?.held).length,
  refusals: refused.map(l => ({ at: l.at, tool: l.what, why: text(l).slice(0, 330) })),
  owner: { screensAndTaps: dana.length, taps: count(dana.filter(l => /tap|press/.test(l.detail.command)), l => String(l.detail.args?.[0]).slice(0, 70)), days: new Set(dana.map(l => l.at.slice(0, 10))).size } }
writeFileSync(run + '/check/agent-work.json', JSON.stringify(result, null, 1))
console.log(JSON.stringify({ ...result, refusals: result.refusals.length }, null, 0)); for (const r of result.refusals) console.log(r.at.slice(0, 16), r.tool, r.why.slice(0, 260))
