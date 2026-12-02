import { randomBytes, randomUUID } from 'node:crypto'
import { expect } from './fixtures'
import { contract } from './contract'
import { signInBrand } from './brand-helpers'
import { openStateDatabase, stateDatabaseFile } from './state-database'
import { OWNER_SIGNIN_PATH, OWNER_SIGNIN_SECONDS, ownerSigninDigest } from '../../src/base/operator-auth/owner-signin-grant.mjs'

type Row = { id: string; name: string; time_zone: string; brand_configured: number; first_run_completed_at: string | null; public_flow_slug: string | null }

// The installed root without a selected public form: the shared Lobby, which reads the same claim as /setup/state.
// The journey starts from an unclaimed installation (no workspace has confirmed first-run setup) and the owner
// confirms /setup; every workspace row is restored afterwards.
contract('HOME-001', 'the installed Lobby offers Finish setup, then Sign in or Open app according to the owner session', async ({ page }) => {
  const file = stateDatabaseFile(process.env.PENCIL_MIGRATION_STATE!)
  const grantId = randomUUID()
  const db = openStateDatabase(file)
  let rows: Row[]
  try {
    rows = db.prepare('SELECT id, name, time_zone, brand_configured, first_run_completed_at, public_flow_slug FROM workspaces').all() as Row[]
    db.prepare('UPDATE workspaces SET first_run_completed_at = NULL, public_flow_slug = NULL').run()
  } finally { db.close() }
  try {
    expect(await (await page.request.get('/setup/state')).json()).toEqual({ state: 'unclaimed' })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-state', 'unclaimed')
    await expect(page.locator('main a[href="/setup"]')).toBeVisible()
    await expect(page.locator('main a[href="/signin"]')).toHaveCount(0)

    await signInBrand(page)
    const confirm = await page.request.post('/setup', { headers: { Origin: process.env.PENCIL_E2E_BASE_URL! }, data: { name: 'Northwind', timeZone: 'Australia/Brisbane' }, maxRedirects: 0 })
    expect(confirm.status()).toBe(303)

    await page.context().clearCookies()
    expect(await (await page.request.get('/setup/state')).json()).toEqual({ state: 'claimed' })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-state', 'claimed')
    const signIn = page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true })
    await expect(signIn).toBeVisible()
    await expect(signIn).toHaveAttribute('href', '/signin')
    await expect(page.locator('main a[href="/setup"]')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    // As in rer signin, issue the grant to the bootstrap owner, or the earliest active owner.
    const token = randomBytes(32).toString('base64url')
    const digest = await ownerSigninDigest(token)
    const now = Date.now()
    const grants = openStateDatabase(file)
    try {
      const result = grants.prepare(`INSERT INTO oa_owner_signins(id, token_hash, operator_id, operator_version, created_at, expires_at)
        SELECT ?, ?, o.id, o.version, ?, ? FROM oa_operators o
        LEFT JOIN oa_bootstrap b ON b.claim_id = o.id
        WHERE o.role = 'owner' AND o.status = 'active'
        ORDER BY b.claim_id IS NULL, o.created_at, o.id LIMIT 1`)
        .run(grantId, digest, now, now + OWNER_SIGNIN_SECONDS * 1000)
      expect(result.changes).toBe(1)
    } finally { grants.close() }
    await page.goto(`${OWNER_SIGNIN_PATH}?token=${token}`)
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page).toHaveURL(/\/app$/)

    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-state', 'claimed')
    const openApp = page.getByRole('link', { name: 'Open app', exact: true })
    await expect(openApp).toBeVisible()
    await expect(openApp).toHaveAttribute('href', '/app')
    await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0)
    await openApp.click()
    await expect(page).toHaveURL(/\/app$/)
    await expect(page.getByRole('heading', { name: 'Your flows' })).toBeVisible()
  } finally {
    const restore = openStateDatabase(file)
    try {
      const update = restore.prepare('UPDATE workspaces SET name = ?, time_zone = ?, brand_configured = ?, first_run_completed_at = ?, public_flow_slug = ? WHERE id = ?')
      for (const row of rows) update.run(row.name, row.time_zone, row.brand_configured, row.first_run_completed_at, row.public_flow_slug, row.id)
      restore.prepare('DELETE FROM oa_owner_signins WHERE id = ?').run(grantId)
    } finally { restore.close() }
  }
})
