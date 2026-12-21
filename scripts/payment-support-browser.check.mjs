// A phone buyer and a separate native desktop session on the same built Worker.
// No server, browser request or Worker fetch can reach an external destination.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { signedWorker } from '../tests/helpers/signed-worker.ts'
import { workshop } from '../tests/helpers/checkout.ts'
import { accessToken, seconds } from '../src/base/agent-door/conformance/crypto.mjs'

let browser, back, receiptCode, stage = 'bootstrap'
const outbound = [], unexpected = []
const worker = await signedWorker(async request => {
  outbound.push(new URL(request.url).pathname)
  if (request.url !== 'https://api.stripe.com/v1/checkout/sessions' || request.method !== 'POST') throw Error('Unexpected fetch')
  back = new URLSearchParams(await request.text()).get('cancel_url')
  return Response.json({ id: 'cs_phone', status: 'open', payment_status: 'unpaid', livemode: false,
    url: 'https://checkout.stripe.com/c/pay/cs_phone', expires_at: seconds() + 3600 })
})
try {
  const { door, api } = worker
  await door.personRequest('/setup', { method: 'POST', body: JSON.stringify({ name: 'Fictional studio', timeZone: 'UTC' }) })
  const { path } = await workshop(worker)
  await api(path + '/notifications', { mode: 'off' }, 'PUT')
  browser = await chromium.launch({ executablePath: process.argv[2] })
  const pageFor = async (owner, width) => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(40000)
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url())
      if (url.href === 'https://checkout.stripe.com/c/pay/cs_phone' && !owner && back) {
        // A browser-followed HTTP redirect can bypass Playwright's route.
        // Start a new intercepted navigation to the actual bound return URL.
        assert.equal(new URL(back).origin, door.origin)
        return route.fulfill({ contentType: 'text/html', body: '<script>location.replace(' + JSON.stringify(back) + ')</script>' })
      }
      if (url.origin !== door.origin || url.pathname === '/api/app/payments') {
        unexpected.push('unexpected request')
        return route.abort()
      }
      const headers = request.headers()
      delete headers['accept-encoding']
      const response = await door.request(url.href, { method: request.method(), body: request.postDataBuffer() ?? undefined,
        headers: { ...headers, ...(owner ? { Cookie: door.person.cookie } : {}) } })
      if (url.pathname.endsWith('/workshop/responses') && response.ok) receiptCode = (await response.clone().json()).supportCode
      const received = Object.fromEntries(response.headers)
      delete received['content-encoding']
      delete received['content-length']
      await route.fulfill({ status: response.status, headers: received, body: Buffer.from(await response.arrayBuffer()) })
    })
    return page
  }
  const phone = await pageFor(false, 390)
  stage = 'open form'
  await phone.goto(door.origin + '/f/workshop')
  await phone.getByRole('textbox').first().fill('Fictional workshop note')
  await phone.locator('footer .primary-button').click()
  stage = 'consent'
  await phone.getByRole('checkbox').first().check()
  await phone.locator('footer .primary-button').click()
  stage = 'checkout'
  await new Promise(resolve => setTimeout(resolve, 5100))
  await phone.getByRole('button', { name: /Pay .* with Stripe/ }).click()

  stage = 'verified return'
  await phone.getByText('Payment support code', { exact: false }).waitFor()
  const supportCode = receiptCode
  assert.match(supportCode, /^PC-[A-F0-9]{32}$/)
  assert.ok((await phone.locator('main').innerText()).includes(supportCode))
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  stage = 'manager'
  const result = await door.tool('pencil.flows.payment_attempt', { supportCode }, {
    token: await accessToken(door, { scope: 'pencil.orders.read', client_id: 'rer-business' }),
  })
  assert.equal(result.result.structuredContent.evidence, 'unresolved')
  stage = 'native support'
  const desktop = await pageFor(true, 1440)
  await desktop.goto(door.origin + '/app/payment-support')
  await desktop.locator('.operator-shell[data-hydrated="true"]').waitFor()
  stage = 'enter code'
  await desktop.getByLabel('Payment support code').fill(supportCode)
  stage = 'check button'
  await desktop.getByRole('button', { name: 'Check attempt' }).click()
  stage = 'check heading'
  await desktop.getByRole('heading', { name: 'Unresolved payment' }).waitFor()
  stage = 'native outcome'
  const text = await desktop.getByRole('region', { name: 'Payment support' }).innerText()
  assert.ok(text.includes('$19.00') && text.includes('Test mode') && !/cs_phone|Fictional workshop note/.test(text))
  stage = 'network confinement'
  assert.deepEqual(unexpected, [])
  assert.deepEqual(outbound, ['/v1/checkout/sessions'])
  console.log('Phone receipt and verified return, signed manager and desktop support passed.')
} catch {
  throw Error('Payment support browser check failed during ' + stage)
} finally {
  await browser?.close()
  await worker.runtime.dispose()
}
