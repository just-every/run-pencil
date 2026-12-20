import { followUpFixture } from './follow-up-fixture.mjs'
import { randomUUID } from 'node:crypto'

// Provision a fresh known recipient through the ordinary signed-in route.
export default async function phaseFixtures(context) {
  const { request, origin, cookie, phase } = context
  const response = await request(new URL('/api/app/distribution/contacts', origin).href, {
    method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Survey recipient', email: `${randomUUID()}@example.invalid` }),
  })
  if (!response.ok) throw new Error('Could not prepare a survey recipient.')
  const { id: contactId } = await response.json()
  const replies = phase === 'autonomous' || phase === 'held' || phase.startsWith('blocked:') ? await followUpFixture(context) : {}
  return { values: { ...replies, contactId, slug: `door-${randomUUID()}`, copySlug: `door-copy-${randomUUID()}` } }
}
