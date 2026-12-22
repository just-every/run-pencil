import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { accessToken, autonomousPolicy, heldPolicy, policyEnvelope, seconds } from '@runeditrun/rer/internal/modules/agent-door/conformance/crypto.mjs'

// These requests use the production relay, signed detachment and person approval
// route against the disposable hosted installation, with no database test door.
export async function proveRelayPrivacy({ hosted, post, sign, cookie, context, mcp, draft }) {
  const get = path => hosted.fetch(path.replace(/^\//, ''), { headers: { Cookie: cookie } })
  async function pull(business = context.business) {
    const iat = seconds()
    return post('/api/rer/agent-decisions', { pull: await sign('rer-agent-decisions+jwt', {
      v: 1, iss: context.signer.issuer, aud: context.origin, sub: context.signer.installationId,
      business, after: 0, limit: 200, iat, exp: iat + 60, jti: randomUUID(),
    }) })
  }
  const live = await pull()
  assert.equal(live.status, 200, 'A positively running Business can pull its decisions')
  assert.ok((await live.json()).decisions.length > 0)
  console.log('PROBE pencil-0.2.104: POST /api/rer/agent-decisions + signed running Business pull -> 200 with decisions')

  const held = await policyEnvelope(context, heldPolicy(), { seq: 2, revision: 2 })
  const adopted = await post('/api/rer/agent-policy', { policy: held.policy })
  assert.equal(adopted.status, 200)
  await adopted.body?.cancel()
  const pending = []
  for (const action of ['approve', 'reject']) {
    const response = await mcp('tools/call', { name: 'pencil.flows.publish', arguments: {
      flowId: draft.flow.id, expectedVersion: draft.flow.draftVersion, expected_revision: draft.flow.draftVersion, idempotency_key: randomUUID(),
    } })
    assert.equal(response.response.status, 200)
    const handle = response.body.result?._meta?.['com.runeditrun/approval']
    assert.ok(handle?.id, 'Publishing under held policy must create an approval')
    const view = await get(`/agents/api/approvals/${handle.id}`)
    assert.equal(view.status, 200)
    const { approval } = await view.json()
    assert.equal(approval.state, 'pending')
    pending.push({ action, approval })
  }
  // A policy alone cannot hand a paired door to another Business.
  const other = await policyEnvelope({ ...context, business: `${context.business}-new` }, autonomousPolicy(), { seq: 3, revision: 3 })
  const switched = await post('/api/rer/agent-policy', { policy: other.policy })
  assert.equal(switched.status, 409)
  await switched.body?.cancel()
  const token = await accessToken(context)
  assert.equal((await mcp('tools/list', {}, token)).response.status, 200, 'The paired Business stays admitted')
  const stopIat = seconds()
  const detached = await sign('rer-business-settings+jwt', {
    v: 1, iss: context.signer.issuer, aud: context.origin, sub: context.signer.installationId,
    business: context.business, email: context.person.email, owner_id: context.person.sub,
    jti: randomUUID(), iat: stopIat, exp: stopIat + 300, rev: 2,
    values: {}, logo: null, team: null, detached: true,
  })
  const stopped = await post('/api/rer/business-settings', { settings: detached })
  assert.equal(stopped.status, 200, 'Signed Business detachment must durably stop Business settings')
  assert.equal((await stopped.json()).rev, 2)
  // Stop ends what waited for a yes: neither answer can run it afterwards.
  for (const { action, approval } of pending) {
    const decided = await post(`/agents/api/approvals/${approval.id}/${action}`, {
      revision: approval.revision, summary_sha256: approval.summary_sha256,
    }, cookie)
    assert.equal(decided.status, 200, 'The native sponsor can still open the historical approval')
    assert.equal((await decided.json()).approval.state, 'refused')
  }
  const native = await get(`/api/app/flows/${draft.flow.id}/draft`)
  assert.equal(native.status, 200)
  const after = await native.json()
  assert.equal(after.flow.status, 'draft', 'A stopped Business approval must not publish the native form')
  assert.equal(after.flow.draftVersion, draft.flow.draftVersion)
  const refused = await pull()
  assert.equal(refused.status, 404, 'A stopped Business must not read any relay decision')
  assert.equal(await refused.text(), '')
  const tokenRefusal = await mcp('tools/list', {}, token)
  assert.equal(tokenRefusal.response.status, 401, 'Stopping Business also ends token admission')
}
