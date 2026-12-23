// The mail service: takes what Pencil hands it, refuses what a real one would refuse at once, and lets some come back later.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

// Addresses that do not exist. The service takes the letter and it comes back minutes later, where Pencil cannot see it.
const nobody = /@(exmaple\.com|gmial\.example\.com)$|^full-mailbox@/i

export function mailService({ file, now, log }) {
  const letters = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [], refused = new Set()
  return {
    take(letter) {
      const outcome = refused.has(letter.to.toLowerCase()) ? 'refused' : nobody.test(letter.to) ? 'came back' : 'arrived'
      const row = { id: randomUUID(), at: new Date(now()).toISOString(), outcome, ...letter }
      letters.push(row); appendFileSync(file, JSON.stringify(row) + '\n'); log('mail', outcome, { to: letter.to, subject: letter.subject })
      return outcome === 'refused' ? Response.json({ error: 'recipient_refused' }, { status: 422 }) : Response.json({ messageId: `<${row.id}@relay.example.com>` }, { status: 202 })
    },
    refuse: address => refused.add(address.toLowerCase()),
    box: to => letters.filter(l => l.to.toLowerCase() === to.toLowerCase() && l.outcome === 'arrived').map(({ html, ...l }) => l),
    all: () => letters.map(({ html, ...l }) => l),
  }
}
