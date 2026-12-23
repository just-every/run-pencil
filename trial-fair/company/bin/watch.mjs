// Wait until the play needs its keeper: a stuck conductor, a new noticeboard post, an error, or the end. Prints what is new.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const run = process.env.RUN, at = f => run + '/' + f, minutes = Number(process.argv[2] ?? 9)
const read = (f, or) => { try { return existsSync(at(f)) ? JSON.parse(readFileSync(at(f), 'utf8')) : or } catch { return or } }
const mark = read('watch.json', { letters: 0, chat: 0, days: 0, errors: 0 }), end = Date.now() + minutes * 6e4
const lines = f => existsSync(at(f)) ? readFileSync(at(f), 'utf8').split('\n').filter(Boolean) : []
for (;;) {
  const letters = read('letters.json', []), stuck = read('stuck.json', null), errors = lines('conductor-errors.jsonl'), days = read('played.json', [])
  const board = letters.slice(mark.letters).filter(l => l.to === 'noticeboard')
  if (stuck || board.length || errors.length > mark.errors || Date.now() > end || days.at(-1) === '04-02') {
    const chat = read('chat.json', [])
    for (const c of chat.slice(mark.chat)) console.log(`[${c.local}] ${c.from}: ${c.text}\n`)
    for (const l of letters.slice(mark.letters)) console.log(`LETTER to ${l.to}: ${JSON.stringify(l)}\n`)
    for (const e of errors.slice(mark.errors)) console.log('ERROR', e)
    console.log('days played', days.at(-1), '· stuck', JSON.stringify(stuck), '· real time', new Date().toISOString())
    writeFileSync(at('watch.json'), JSON.stringify({ letters: letters.length, chat: chat.length, days: days.length, errors: errors.length }))
    process.exit(0)
  }
  await new Promise(r => setTimeout(r, 2000))
}
