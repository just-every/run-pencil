import { randomUUID, webcrypto } from 'node:crypto'
import { expect, vi } from 'vitest'
import { emittedWorker } from './emitted-worker.mjs'
import { createProtocol } from '../../src/base/agent-door/conformance/protocol.mjs'
import { autonomousPolicy, seconds, signJws } from '../../src/base/agent-door/conformance/crypto.mjs'
import { openFromBusiness } from './business-open.mjs'
import surface from '../../agent-surface.json' with { type: 'json' }

const origin = 'https://forms.example.test', email = 'owner@example.test'

export async function signedWorker(outbound: (request: Request) => Promise<Response>, provider = 'rer', prior?: { directory: string; surface: typeof surface }) {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const kid = randomUUID(), installationId = randomUUID(), issuer = 'https://issuer.example.test'
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  const business = 'synthetic-pencil', sub = randomUUID()
  const bindings = {
    APP_ORIGIN: origin, SEED_ADMIN_EMAIL: email, SESSION_SECRET: randomUUID(), SETUP_TOKEN: randomUUID(),
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' } }),
    MAIL_PROVIDER: provider, MAIL_FROM: 'Studio <apps@relay.example.test>', MAIL_RELAY_URL: 'https://mail.example.test/api/managed-mail/send',
    MAIL_API_KEY: randomUUID(), PENCIL_LOCAL_DEVELOPMENT: 'false', SEED_SAMPLE_DATA: 'false',
  }
  let runtime = await emittedWorker(bindings, outbound, prior?.directory)
  try {
    let serial = 0
    const fetch = (url: string, init: RequestInit) => runtime.dispatchFetch(url, { ...init,
      headers: { Host: new URL(origin).host, 'CF-Connecting-IP': '192.0.2.' + ++serial,
        ...(vi.isFakeTimers() && { 'X-Test-Clock': String(Date.now()) }), ...init.headers } })
    const boot = await fetch(origin + '/auth/bootstrap', { method: 'POST', redirect: 'manual',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bindings.SETUP_TOKEN, displayName: 'Synthetic owner' }) })
    expect(boot.status).toBe(303)
    const cookie = boot.headers.get('set-cookie')!.split(';')[0]
    const signer = { privateKey: pair.privateKey, issuer, installationId, kid }
    const door = createProtocol({ origin, fetch, surface: prior?.surface ?? surface, business, consent: randomUUID(), agentId: randomUUID(),
      signer, person: { email, sub, cookie },
      points: [], seq: 0, revision: 0 })
    const api = async (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
      const init = { method, body: JSON.stringify(body) }
      const response = path.startsWith('/api/public/')
        ? await door.request(path, { ...init, headers: { Origin: origin, 'Content-Type': 'application/json' } })
        : await door.personRequest(path, init)
      expect(response.ok, path + (response.ok ? '' : ' ' + await response.clone().text())).toBe(true)
      return response.status === 204 ? undefined : response.json()
    }
    const link = async (rev: number, detached = false) => {
      const iat = seconds()
      await api('/api/rer/business-settings', { settings: await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
        v: 1, iss: issuer, aud: origin, sub: installationId, business, email, owner_id: sub,
        jti: randomUUID(), iat, exp: iat + 300, rev, values: {}, logo: null, team: null, ...(detached && { detached }),
      }) })
    }
    /** The owner presses Open in the Business: from then on their session can say yes. */
    const open = async () => { door.person.cookie = await openFromBusiness({ database: name => runtime.getD1Database(name), origin, fetch, signer, ownerId: sub }) }
    await link(1)
    await door.adopt(autonomousPolicy())
    // An older build cannot take a signed Open. Its first session decides there, as it did then.
    if (!prior) await open()
    return { door, api, link, open, email, get runtime() { return runtime },
      async repair() {
        // Simulate provisioning a fresh pairing over the retained stores.
        const db = await runtime.getD1Database('DB')
        await db.prepare('DELETE FROM bs_settings').run()
        await link(1)
        // One revision number is one document: send again what the Business last sent.
        await door.adopt(door.document, { revision: door.revision })
      },
      async restart(directory?: string) { runtime = await runtime.restart(undefined, directory) } }
  } catch (error) { await runtime.dispose(); throw error }
}
