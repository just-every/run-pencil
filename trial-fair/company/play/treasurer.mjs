// The paper with the invented card keys that the world made for this run.
import { readFileSync, writeFileSync } from 'node:fs'
export function treasurer(run) {
  const { secretKey, webhookSecret } = JSON.parse(readFileSync(run + '/keys.json', 'utf8')).card
  writeFileSync(run + '/dana/stripe-from-the-treasurer.txt', `Stripe restricted key: ${secretKey}\nWebhook signing secret: ${webhookSecret}\nThe webhook at Stripe is already set up for our Pencil address.\n`)
}
