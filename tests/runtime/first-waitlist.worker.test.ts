import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test'
import { beforeAll, expect } from 'vitest'
import { applyFirstRun } from '../../src/core/app/first-run'
import worker from '../../src/core/app/worker'
import { contract } from '../../src/test/contract'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
beforeAll(() => applyD1Migrations(env.DB, __PENCIL_CORE_MIGRATIONS__))

const content = { name: 'Northwind Launch', timeZone: 'Australia/Brisbane', firstForm: 'waitlist' }

contract(['DASH-001', 'FLOW-001'], 'company waitlist setup leaves an editable draft private until the owner publishes it', async () => {
  const appOrigin = 'https://forms.example.test'
  const hosted = { ...env, SEED_SAMPLE_DATA: 'false', APP_ORIGIN: appOrigin, PENCIL_LOCAL_DEVELOPMENT: 'false', MAIL_PROVIDER: 'none',
    SEED_ADMIN_EMAIL: 'waitlist-owner@example.test', SETUP_TOKEN: 'synthetic-waitlist-owner-setup-token' }
  const installed = withFirstRun(worker, {
    content,
    apply: (runtime: typeof hosted, values) => applyFirstRun(runtime.DB, values),
  })
  let cookie: string | undefined
  const call = (path: string, body?: unknown) => installed.fetch(new Request(appOrigin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Origin: appOrigin, 'CF-Connecting-IP': '192.0.2.77', 'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), hosted, {} as ExecutionContext)

  expect((await call('/api/public/flows/waitlist')).status).toBe(404)
  const claim = await call('/auth/bootstrap', { token: hosted.SETUP_TOKEN, displayName: 'Waitlist owner' })
  expect(claim.status).toBe(303)
  cookie = claim.headers.get('set-cookie')!.split(';')[0]
  expect(await (await call('/api/app/workspace')).json()).toMatchObject({ name: content.name, timeZone: content.timeZone })
  const dashboard = await (await call('/api/app/dashboard')).json() as { id: string; status: string }[]
  expect(dashboard).toEqual([expect.objectContaining({ status: 'draft' })])

  const path = '/api/app/flows/' + dashboard[0].id
  const draft = await (await call(path + '/draft')).json() as { flow: { draftVersion: number }; steps: unknown[] }
  expect(draft.steps).toEqual([expect.objectContaining({ questionType: 'email', required: true }), expect.objectContaining({ kind: 'completion' })])
  expect((await call(path + '/publish', { expectedVersion: draft.flow.draftVersion })).status).toBe(201)
  const flow = await call('/api/public/flows/waitlist')
  expect(flow.status).toBe(200)
  expect(await flow.json()).toMatchObject({ flow: { id: dashboard[0].id } })
})
