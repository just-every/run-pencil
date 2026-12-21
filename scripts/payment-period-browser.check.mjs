// Native Payments period view and owner comparison on a built Worker, at 1440 and 390.
// Fictional orders, synthetic signed events and an intercepted provider only.
// Pass an installed Chromium path first and, optionally, a screenshot directory.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { signedWorker } from '../tests/helpers/signed-worker.ts'
import { workshop } from '../tests/helpers/checkout.ts'
import { charge, history, network, postEvent, refund } from '../tests/helpers/period-fixture.ts'

const [executablePath, shots] = process.argv.slice(2)
const x = network(), unexpected = []
let browser, stage = 'bootstrap'
const worker = await signedWorker(x.handler)
try {
  const { door, api } = worker
  await door.personRequest('/setup', { method: 'POST', body: JSON.stringify({ name: 'Fictional studio', timeZone: 'UTC' }) })
  const { base, path, start, webhookSecret } = await workshop(worker)
  await api(path + '/notifications', { mode: 'off' }, 'PUT')
  const order = await start()
  await new Promise(resolve => setTimeout(resolve, 5100))
  await api(base + '/responses', order)
  const now = Math.floor(Date.now() / 1000), day = new Date(now * 1000).toISOString().slice(0, 10)
  const { id, ref } = x.starts[0], c = charge(0, now - 60)
  await postEvent(door, webhookSecret, 'checkout.session.completed', c.created, { id, client_reference_id: ref,
    metadata: { pencil_response: ref, pencil_attempt: '1' }, payment_status: 'paid', currency: 'usd',
    payment_intent: c.payment_intent, amount_subtotal: c.amount, amount_total: c.amount })
  x.charges.push(c)
  await history(await worker.runtime.getD1Database('DB'), ref, 300)
  const r = refund('old_1', now - 30)
  x.refunds.push(r)
  await postEvent(door, webhookSecret, 'refund.created', r.created, r)

  browser = await chromium.launch({ executablePath })
  const pageFor = async width => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block', acceptDownloads: true })
    page.setDefaultTimeout(40000)
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url())
      if (url.origin !== door.origin) { unexpected.push(url.origin); return route.abort() }
      const headers = request.headers()
      delete headers['accept-encoding']
      const response = await door.request(url.href, { method: request.method(), body: request.postDataBuffer() ?? undefined,
        headers: { ...headers, Cookie: door.person.cookie } })
      const received = Object.fromEntries(response.headers)
      delete received['content-encoding']
      delete received['content-length']
      await route.fulfill({ status: response.status, headers: received, body: Buffer.from(await response.arrayBuffer()) })
    })
    await page.goto(door.origin + '/app/payments')
    await page.locator('.operator-shell[data-hydrated="true"]').waitFor()
    return page
  }
  const region = page => page.getByRole('region', { name: 'Recorded money by period' })
  const readPeriod = async (page, period) => {
    await page.getByLabel('UTC day or month', { exact: true }).fill(period)
    await page.getByLabel('Mode', { exact: true }).selectOption('test')
    await page.getByRole('button', { name: 'Read recorded period' }).click()
    await region(page).getByRole('status').waitFor()
    return region(page).innerText()
  }

  stage = 'desktop day'
  const desktop = await pageFor(1440)
  const today = await readPeriod(desktop, day)
  for (const part of ['Test mode, simulated', '$19.00 · 1', '$4.00 · 1 ($4.00 for earlier orders)', 'Recorded net\n$15.00', 'Stripe comparison: not checked'])
    assert.ok(today.includes(part), part)
  assert.doesNotMatch(today, /old_1|pi_|ch_|re_|cs_|Please pause/)
  stage = 'export'
  const [download] = await Promise.all([desktop.waitForEvent('download'), region(desktop).getByRole('button', { name: 'Export recorded period' }).click()])
  const csv = await readFile(await download.path(), 'utf8')
  const lines = csv.split('\r\n')
  assert.equal(lines[0], 'date,mode,currency,category,cents,basis,orderBeforePeriod')
  assert.deepEqual(lines.slice(1, -1).map(line => line.split(',')[3]), ['"capture"', '"refund"'])
  assert.match(lines.at(-1), /^"status","complete","[0-9-]+","test","recordedNetCents","1500"/)
  assert.doesNotMatch(csv, /old_1|pi_|ch_|re_|cs_/)
  if (shots) await region(desktop).screenshot({ path: join(shots, 'period-day-1440.png') })

  stage = 'desktop month in parts'
  const old = await readPeriod(desktop, '2025-01')
  assert.ok(old.includes('$5,700.00 · 300'), 'old month captures')
  assert.equal(await region(desktop).locator('tbody tr').count(), 300)

  stage = 'scope change clears the result'
  await desktop.getByLabel('Mode', { exact: true }).selectOption('live')
  assert.equal(await region(desktop).getByRole('status').count(), 0)

  stage = 'owner comparison'
  await desktop.getByText('Compare with Stripe', { exact: true }).click()
  await desktop.getByLabel('Comparison UTC day or month').fill(day)
  await desktop.getByRole('button', { name: 'Compare period' }).click()
  await desktop.getByText('No differences found in linked Stripe activity.', { exact: true }).waitFor()
  stage = 'adverse comparison'
  x.refunds = [refund('old_2', r.created)]
  await desktop.getByRole('button', { name: 'Compare period' }).click()
  await desktop.getByText('2 differences: review these payments in Stripe.', { exact: true }).waitFor()
  if (shots) await desktop.locator('details', { hasText: 'Compare with Stripe' }).screenshot({ path: join(shots, 'compare-differences-1440.png') })
  x.fault = 'missing'
  await desktop.getByRole('button', { name: 'Compare period' }).click()
  await desktop.getByText(/could not be read completely/).waitFor()
  assert.equal(await desktop.getByText(/differences: review/).count(), 0)
  if (shots) await desktop.locator('details', { hasText: 'Compare with Stripe' }).screenshot({ path: join(shots, 'compare-incomplete-1440.png') })

  stage = 'phone'
  const phone = await pageFor(390)
  const small = await readPeriod(phone, day)
  assert.ok(small.includes('$15.00'))
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (shots) await region(phone).screenshot({ path: join(shots, 'period-day-390.png') })

  stage = 'network confinement'
  assert.deepEqual(unexpected, [])
  assert.equal(x.unexpected, 0)
  console.log('Native period read, export, multi-part month, scope reset and owner comparison passed at 1440 and 390.')
} catch (error) {
  throw Error('Payment period browser check failed during ' + stage, { cause: error })
} finally {
  await browser?.close()
  await worker.runtime.dispose()
}
