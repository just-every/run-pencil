import { expect, test } from './fixtures'
import { contract } from './contract'
import { nativeHost, signInBrand } from './brand-helpers'
import type { BrowserContext, Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { proveWordpressEmbed } from './wordpress-embed'
import type { BuilderDraft, Ledger } from '../../src/core/app/api'
import { parseCsv } from '../../src/core/features/importing/csv'

type AttributionWindow = Window & {
  embedInitializations: unknown[]
  holdInitialization: boolean
  withheldInitialization: boolean
  pencil: [string, Record<string, string>][]
  events: { type: string; detail: unknown }[]
}

contract(['DIST-021', 'FIELD-001'], 'inline and popup embeds branch and export campaign values without forwarding undeclared parameters', async ({ page, browser }, info) => {
  test.setTimeout(90_000)
  await signInBrand(page)
  const origin = process.env.PENCIL_E2E_BASE_URL!
  const call = async <T,>(path: string, method = 'GET', data?: unknown) => {
    const response = await page.request.fetch(path, { method, headers: { Origin: origin }, ...(data === undefined ? {} : { data }) })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json() as Promise<T>
  }
  const slug = `embed-campaign-${crypto.randomUUID()}`
  const flow = await call<{ id: string }>('/api/app/flows', 'POST', { title: 'Campaign feedback', slug })
  const base = `/api/app/flows/${flow.id}`, read = () => call<BuilderDraft>(`${base}/draft`)
  const scenarios = [
    { mode: 'inline', campaign: 'spring', heading: 'Spring feedback received' },
    { mode: 'popup', campaign: 'first-visit', heading: 'First visit feedback received' },
    { mode: 'popup', campaign: 'fixed', heading: 'Fixed campaign feedback received' },
  ]
  for (const step of [
    { kind: 'question', questionType: 'number', prompt: 'How many people visited?', required: true },
    ...['General feedback received', ...scenarios.map(scenario => scenario.heading)].map(prompt => ({ kind: 'completion', questionType: null, prompt })),
  ]) await call(`${base}/draft/steps`, 'POST', { expectedVersion: (await read()).flow.draftVersion, step })
  const campaignFields = ['utm_campaign', 'utm_source', 'utm_medium', 'utm_unlisted', 'utm_retired'].map(name => ({ id: name, name, type: 'text', category: 'campaign' }))
  const clickFields = ['gclid', 'fbclid', 'ga_client_id'].map(name => ({ id: name, name, type: 'text', category: 'click_id' }))
  const formSettings = { identityMode: 'anonymous', hiddenFields: [...campaignFields, ...clickFields] }
  await call(`${base}/draft/settings`, 'PUT', { expectedVersion: (await read()).flow.draftVersion, settings: formSettings })
  const draft = await read()
  await call(`${base}/draft/branches`, 'PUT', {
    expectedVersion: draft.flow.draftVersion,
    rules: scenarios.map(({ campaign }, position) => ({
      sourceStepId: draft.steps[0].id, destinationStepId: draft.steps[position + 2].id, position,
      predicateKind: 'equals', expectedValue: null,
      condition: { kind: 'test', stepId: 'hidden:utm_campaign', operator: 'equals', value: campaign },
    })),
  })
  await call(`${base}/publish`, 'POST', { expectedVersion: (await read()).flow.draftVersion })
  await call(`${base}/draft/settings`, 'PUT', {
    expectedVersion: (await read()).flow.draftVersion,
    settings: { ...formSettings, hiddenFields: [...formSettings.hiddenFields, { id: 'secret', name: 'secret', type: 'text', category: 'plain' }] },
  })

  const workspace = await call<Record<string, unknown>>('/api/app/workspace')
  const visitorContext = await browser.newContext({ extraHTTPHeaders: {}, viewport: page.viewportSize()! })
  const privateParameter = 'synthetic-pencil-undeclared-campaign'
  try {
    for (const { mode, campaign, heading } of scenarios) {
      const fixed = campaign === 'fixed' ? ` data-pencil-utm_campaign="fixed" data-pencil-utm_medium="${'x'.repeat(1001)}"` : ''
      const queuedMedium = campaign === 'fixed' ? ", utm_medium: 'email'" : ''
      const forwarded = ['utm_campaign', 'gclid', 'fbclid', 'secret']
      if (campaign === 'first-visit') forwarded.push('utm_retired', 'utm_content')
      if (campaign === 'fixed') forwarded.push('utm_campaign', ...Array.from({ length: 16 }, (_, index) => `unused_${index}`), 'utm_unlisted')
      const hold = mode === 'inline' ? `window.holdInitialization = true;
        addEventListener('message', event => {
          if (window.holdInitialization && event.data?.type === 'pencil:loaded') {
            window.withheldInitialization = true;
            event.stopImmediatePropagation();
          }
        }, true);` : ''
      const host = await nativeHost(`<script>${hold}
        window.pencil = [['hidden', {utm_source: 'newsletter', secret: '${privateParameter}'${queuedMedium}}]];
        document.cookie = '_ga=GA1.1.123456789.1700000000; path=/';</script>
        <script async src="${origin}/embed.js?flow=${slug}" referrerpolicy="origin" data-pencil-mode="${mode}"
          data-pencil-forward="${forwarded.join(', ')}" data-pencil-ga4="cookie" data-pencil-secret="${privateParameter}"${fixed}></script>`)
      const visitor = await visitorContext.newPage()
      try {
        await call('/api/app/workspace', 'PUT', { ...workspace, embedAllowedOrigins: [host.origin] })
        const url = `${host.origin}/landing?utm_campaign=spring&gclid=G1&fbclid=F1&secret=${privateParameter}&utm_unlisted=unlisted-value&utm_retired=retired-value&utm_content=new-promotion`
        const requests: { url: string; referer?: string; body: string | null }[] = []
        visitor.on('request', request => {
          if (new URL(request.url()).origin === origin) requests.push({ url: request.url(), referer: request.headers().referer, body: request.postData() })
        })
        await visitor.addInitScript(() => {
          const evidence = window as AttributionWindow
          evidence.embedInitializations = []
          addEventListener('message', event => {
            if (event.data?.type === 'pencil:init') evidence.embedInitializations.push(event.data)
          })
        })
        await visitor.goto(url)
        if (mode === 'popup') {
          const opener = visitor.getByRole('button', { name: 'Open form', exact: true })
          await expect(opener).toBeVisible()
          if (campaign === 'first-visit') {
            await call(`${base}/draft/settings`, 'PUT', {
              expectedVersion: (await read()).flow.draftVersion,
              settings: { ...formSettings, hiddenFields: [...formSettings.hiddenFields.filter(field => field.name !== 'utm_retired'),
                { id: 'utm_content', name: 'utm_content', type: 'text', category: 'campaign' }] },
            })
            await call(`${base}/publish`, 'POST', { expectedVersion: (await read()).flow.draftVersion })
            await visitor.route(`${origin}/embed.js?flow=${slug}`, route => route.abort(), { times: 1 })
          }
          await visitor.evaluate(() => (window as AttributionWindow).pencil.push(['hidden', { utm_campaign: 'first-visit' }]))
          await opener.click()
          if (campaign === 'first-visit') {
            await expect(visitor.getByRole('status')).toHaveText('The form could not open.')
            const retry = visitor.getByRole('button', { name: 'Retry opening form', exact: true })
            await visitor.keyboard.press('Shift+Tab')
            await expect(retry).toBeFocused()
            await retry.press('Enter')
          }
        }
        const frame = visitor.frameLocator('iframe')
        const answer = frame.getByRole('spinbutton')
        await expect(answer).toBeVisible()
        const src = new URL((await visitor.locator('iframe').getAttribute('src'))!)
        expect(src.search).toBe('')
        const challenge = new URLSearchParams(src.hash.slice(1)).get('pencil-embed')
        const child = visitor.frames().find(candidate => candidate.url() === src.href)!
        if (mode === 'inline') {
          await expect.poll(() => visitor.evaluate(() => (window as AttributionWindow).withheldInitialization)).toBe(true)
          expect(await child.evaluate(() => (window as AttributionWindow).embedInitializations)).toEqual([])
          await expect(answer).toBeDisabled()
          await expect(frame.getByRole('button', { name: 'Submit response', exact: true })).toBeDisabled()
          await visitor.evaluate(() => { (window as AttributionWindow).holdInitialization = false })
          await child.evaluate(challenge => parent.postMessage({ type: 'pencil:loaded', challenge }, '*'), challenge)
        }
        await expect(answer).toBeEnabled()
        const initializations = await child.evaluate(() => (window as AttributionWindow).embedInitializations)
        expect(initializations.length).toBeGreaterThan(0)
        for (const initialization of initializations) expect(initialization).toEqual({
          type: 'pencil:init', challenge,
          hidden: {
            utm_campaign: campaign, utm_source: 'newsletter', gclid: 'G1', fbclid: 'F1', ga_client_id: '123456789.1700000000',
            ...(campaign === 'fixed' ? { utm_medium: '' } : {}),
            ...(campaign === 'first-visit' ? { utm_content: 'new-promotion' } : {}),
          },
        })
        await answer.fill('3')
        await visitor.waitForTimeout(3200)
        await frame.getByRole('button', { name: 'Submit response', exact: true }).click()
        await expect(frame.getByRole('heading', { name: heading, exact: true })).toBeVisible()
        await expect.poll(() => visitor.evaluate(() => (window as AttributionWindow).events.filter(event => event.type === 'pencil:completed').length)).toBe(1)
        const events = await visitor.evaluate(() => (window as AttributionWindow).events)
        expect(events.every(event => ['pencil:loaded', 'pencil:height', 'pencil:completed'].includes(event.type))).toBe(true)
        expect(JSON.stringify(events)).not.toMatch(/utm_campaign|newsletter|responseId/)
        expect(requests.some(request => new URL(request.url).pathname === `/embed/${slug}`)).toBe(true)
        expect(requests.some(request => request.body?.includes(`"utm_campaign":"${campaign}"`))).toBe(true)
        for (const request of requests) {
          expect(request.url).not.toMatch(/utm_campaign|utm_source|utm_content|utm_retired|gclid|fbclid|ga_client_id/)
          expect(request.referer ?? '').not.toContain('utm_campaign')
          expect(JSON.stringify(request)).not.toMatch(/secret|undeclared-campaign|unlisted-value|retired-value/)
        }
        await visitor.screenshot({ path: info.outputPath(`${mode}-campaign-${campaign}.png`), fullPage: true })
      } finally { await visitor.close(); await host.close() }
    }

    // A plain iframe uses its URL fields even when a legacy checkout challenge is present.
    const legacyChallenge = 'a'.repeat(32)
    const plainHost = await nativeHost(`<iframe title="Feedback form" sandbox="allow-scripts allow-forms"
      referrerpolicy="origin" src="${origin}/embed/${slug}?utm_campaign=spring&amp;secret=${privateParameter}#pencil-embed=${legacyChallenge}"></iframe>`)
    const plain = await visitorContext.newPage()
    try {
      await call('/api/app/workspace', 'PUT', { ...workspace, embedAllowedOrigins: [plainHost.origin] })
      await plain.goto(plainHost.origin)
      const frame = plain.frameLocator('iframe')
      const answer = frame.getByRole('spinbutton')
      await answer.fill('3')
      const child = plain.frames().find(candidate => candidate.url().includes(`/embed/${slug}`))!
      await child.evaluate(() => {
        addEventListener('message', event => {
          if (event.data?.type === 'pencil:init') document.body.dataset.initSeen = 'yes'
        })
      })
      await plain.locator('iframe').evaluate((iframe: HTMLIFrameElement, challenge) => {
        iframe.contentWindow!.postMessage({ type: 'pencil:init', challenge, hidden: { utm_campaign: 'fixed' } }, '*')
      }, legacyChallenge)
      await expect(frame.locator('body')).toHaveAttribute('data-init-seen', 'yes')
      await plain.waitForTimeout(3200)
      await frame.getByRole('button', { name: 'Submit response', exact: true }).click()
      await expect(frame.getByRole('heading', { name: 'Spring feedback received', exact: true })).toBeVisible()
    } finally { await plain.close(); await plainHost.close() }

    const storedFields = (campaign: string) => [
      { id: 'utm_campaign', name: 'utm_campaign', type: 'text', value: campaign },
      { id: 'utm_source', name: 'utm_source', type: 'text', value: 'newsletter' },
      ...(campaign === 'first-visit' ? [{ id: 'utm_content', name: 'utm_content', type: 'text', value: 'new-promotion' }] : []),
    ]
    const expectedFields = [...scenarios.map(({ campaign }) => storedFields(campaign)), storedFields('spring').slice(0, 1)]
    const ledger = await call<Ledger>(`${base}/ledger`)
    expect(ledger.total).toBe(expectedFields.length)
    expect(ledger.responses.map(response => response.hiddenFields)).toEqual(expect.arrayContaining(expectedFields))
    expect(ledger.responses.map(response => response.discardedParameters).sort()).toEqual([1, 3, 3, 4])
    const { token } = await call<{ token: string }>(`${base}/responses/export/start?format=csv`)
    const exported = await page.request.get(`${base}/responses/export?token=${encodeURIComponent(token)}`)
    expect(exported.status()).toBe(200)
    const csv = await exported.text()
    const parsed = parseCsv(csv)
    expect(parsed.errors).toEqual([])
    const [header, ...rows] = parsed.rows
    expect(rows).toHaveLength(expectedFields.length)
    expect(rows.map(row => JSON.parse(row[header.indexOf('hidden_fields_json')]))).toEqual(expect.arrayContaining(expectedFields))
    expect(csv).not.toMatch(/secret|undeclared-campaign|unlisted-value|retired-value/)
  } finally {
    await visitorContext.close()
    await call('/api/app/workspace', 'PUT', workspace)
  }
})

contract(['DIST-013', 'DIST-002', 'DIST-009', 'BASE-PUBLIC-001', 'BASE-PUBLIC-002'], 'copied async script mounts an opaque allowed-host iframe, resizes, emits only permitted events and rejects malicious messages', async ({ page, context, browser }, info) => {
  test.setTimeout(300_000)
  await page.setViewportSize(info.project.name === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 })
  await signInBrand(page)
  const origin = process.env.PENCIL_E2E_BASE_URL!
  const workspace = await page.request.get('/api/app/workspace').then(r => r.json())
  const headers = { Origin: origin }
  const flow = await page.request.post('/api/app/flows', { headers, data: { title: 'Embedded feedback', slug: `embed-${crypto.randomUUID().slice(0, 8)}`, template: 'feedback' } }).then(r => r.json())
  let draft = await page.request.get(`/api/app/flows/${flow.id}/draft`).then(r => r.json())
  expect((await page.request.put(`/api/app/flows/${flow.id}/draft/settings`, { headers, data: { expectedVersion: draft.flow.draftVersion, settings: { identityMode: 'anonymous', hiddenFields: [
    { id: 'synthetic-pencil-campaign', name: 'utm_campaign', type: 'text', category: 'campaign' },
    { id: 'synthetic-pencil-source', name: 'utm_source', type: 'text', category: 'campaign' },
  ] } } })).status()).toBe(200)
  draft = await page.request.get(`/api/app/flows/${flow.id}/draft`).then(r => r.json())
  expect((await page.request.post(`/api/app/flows/${flow.id}/publish`, { headers, data: { expectedVersion: draft.flow.draftVersion } })).status()).toBe(201)
  await page.goto(`/app/flows/${flow.id}/builder`)
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const snippet = await page.getByRole('textbox', { name: 'Script embed', exact: true }).inputValue()
  expect(snippet).toContain(`<script async src="${origin}/embed.js?flow=${flow.slug}"`)
  expect(snippet).not.toMatch(/token|response|answer|contact/i)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: 'Copy script embed', exact: true }).click()
  await expect(page.getByText('Script embed copied.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(snippet)
  const iframeAlternative = await page.getByRole('textbox', { name: 'Embed code', exact: true }).inputValue()
  expect(iframeAlternative).toContain('sandbox="allow-scripts allow-forms"')
  const host = await nativeHost(snippet)
  let visitor: Page | undefined
  let visitorContext: BrowserContext | undefined
  try {
    expect((await page.request.put('/api/app/workspace', { headers, data: { ...workspace, embedAllowedOrigins: [host.origin] } })).status()).toBe(200)
    // A real host browser has no operator test headers or cookies. In particular,
    // custom identity headers would trigger preflights in the opaque child.
    visitorContext = await browser.newContext({ extraHTTPHeaders: {} })
    const checkoutAttempts:string[]=[]
    await visitorContext.route('https://checkout.stripe.com/**',route=>{
      checkoutAttempts.push(route.request().url())
      return route.abort('aborted')
    })
    visitor = await visitorContext.newPage()
    await visitor.setViewportSize(info.project.name === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    // The browser supplies public API Origin=null from the opaque child.
    const errors: string[] = [], requested: string[] = []
    visitor.on('pageerror', error => errors.push(error.message))
    visitor.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    visitor.on('request', request => requested.push(new URL(request.url()).origin))
    await visitor.goto(host.origin)
    const iframe = visitor.locator('iframe')
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-forms allow-top-navigation-by-user-activation')
    const frame = visitor.frameLocator('iframe')
    await expect(frame.getByRole('radio', { name: 'Great', exact: true })).toBeVisible()
    await expect.poll(() => visitor!.evaluate(() => (window as unknown as { events: { type: string }[] }).events.some(e => e.type === 'pencil:loaded'))).toBe(true)
    expect(await visitor.evaluate(() => document.querySelector('iframe')!.contentDocument)).toBeNull()
    expect(await visitor.evaluate(() => { try { void document.querySelector('iframe')!.contentWindow!.document.body; return false } catch { return true } })).toBe(true)
    const child = visitor.frames().find(f => f.url().includes('/embed/'))!
    const assertHeight = async () => {
      const actual = await child.locator('main').evaluate(el => Math.ceil(el.getBoundingClientRect().height))
      await expect.poll(() => iframe.evaluate(el => parseInt((el as HTMLIFrameElement).style.height))).toBe(actual)
      expect(await child.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true)
      expect(await visitor!.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect((await new AxeBuilder({ page: visitor! }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([])
      return actual
    }
    const firstHeight = await assertHeight()
    await child.evaluate(()=>{
      const observed=window as unknown as {acknowledgements:unknown[]}
      observed.acknowledgements=[]
      addEventListener('message',event=>observed.acknowledgements.push(event.data))
      parent.postMessage({type:'pencil:loaded',challenge:new URLSearchParams(location.hash.slice(1)).get('pencil-embed')},'*')
    })
    await expect.poll(()=>child.evaluate(()=>(window as unknown as {acknowledgements:{type:string}[]}).acknowledgements.some(message=>message.type==='pencil:init'))).toBe(true)
    const acknowledgements=await child.evaluate(()=>(window as unknown as {acknowledgements:unknown[]}).acknowledgements)
    expect(acknowledgements).toEqual([{type:'pencil:init',hidden:{},challenge:new URLSearchParams(new URL((await iframe.getAttribute('src'))!).hash.slice(1)).get('pencil-embed')}])
    expect(await visitor.evaluate(()=>(window as unknown as {events:{type:string}[]}).events.filter(event=>event.type==='pencil:loaded'))).toHaveLength(1)
    if(process.env.PENCIL_CAPTURE_DIR) {
      await mkdir(process.env.PENCIL_CAPTURE_DIR,{recursive:true})
      await visitor.screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-script-embed-public.png`),fullPage:true})
    }
    const before = await visitor.evaluate(() => JSON.stringify((window as unknown as { events: unknown[] }).events))
    await visitor.evaluate(() => {
      const frame = document.querySelector('iframe')!
      const challenge = new URLSearchParams(new URL(frame.src).hash.slice(1)).get('pencil-embed')!
      window.postMessage({ type: 'pencil:height', challenge, height: 1 }, '*')
      window.postMessage({ type: 'pencil:checkout', challenge, url:'https://checkout.stripe.com/c/pay/synthetic-pencil-1',sessionId:'synthetic-pencil-1' }, '*')
      frame.contentWindow!.postMessage({ type: 'pencil:init', challenge, answers: 'must-be-refused' }, '*')
    })
    const barrier=crypto.randomUUID()
    await child.evaluate(barrier => {
      const challenge = new URLSearchParams(location.hash.slice(1)).get('pencil-embed')!
      for (const data of [{ type: 'pencil:completed', challenge, responseId: 'must-be-refused' }, { type: 'pencil:height', challenge, height: 1, answers: [] }, { type: 'pencil:height', challenge: '00'.repeat(16), height: 1 }, { type: 'pencil:height', challenge, height: -1 }]) parent.postMessage(data, '*')
      const checkout={type:'pencil:checkout',challenge,url:'https://checkout.stripe.com/c/pay/synthetic-pencil-2',sessionId:'synthetic-pencil-2'}
      for(const url of ['http://checkout.stripe.com/c/pay/synthetic-pencil-3','https://checkout.stripe.com.hostile.invalid/pay','https://checkout.stripe.com@hostile.invalid/pay','https://private@checkout.stripe.com/pay','https://checkout.stripe.com:444/pay','https://checkout.stripe.com./pay','javascript:alert(1)'])parent.postMessage({...checkout,url},'*')
      for(const sessionId of ['', 'x'.repeat(1000), 'synthetic-pencil-4\ninvalid', 'synthetic-pencil-5😀', 7])parent.postMessage({...checkout,sessionId},'*')
      for(const data of [{type:'pencil:checkout',challenge,url:checkout.url},{...checkout,challenge:'00'.repeat(16)},{...checkout,responseId:'must-be-refused'},{...checkout,payment:{state:'pending'}},{...checkout,type:'pencil:loaded'}])parent.postMessage(data,'*')
      parent.postMessage({type:'test:message-barrier',barrier},'*')
    },barrier)
    await expect.poll(()=>visitor!.evaluate(barrier=>(window as unknown as {messages:{type?:string;barrier?:string}[]}).messages.some(message=>message.type==='test:message-barrier'&&message.barrier===barrier),barrier)).toBe(true)
    expect(await visitor.evaluate(() => JSON.stringify((window as unknown as { events: unknown[] }).events))).toBe(before)
    expect(checkoutAttempts).toEqual([])
    expect(visitor.url()).toBe(`${host.origin}/`)
    await frame.getByRole('radio', { name: 'Great', exact: true }).click()
    await frame.getByRole('button', { name: 'Continue', exact: true }).click()
    await frame.getByRole('textbox', { name: 'What could we do better?' }).fill('Private answer never sent to the host.')
    await assertHeight()
    await frame.getByRole('button', { name: 'Submit response', exact: true }).click()
    await expect(frame.getByRole('heading', { name: 'Thank you. Your response has been received.' })).toBeVisible()
    const finalHeight = await assertHeight()
    if(process.env.PENCIL_CAPTURE_DIR)await visitor.screenshot({path:join(process.env.PENCIL_CAPTURE_DIR,`${info.project.name}-script-embed-completed.png`),fullPage:true})
    expect(finalHeight).not.toBe(firstHeight)
    await expect.poll(() => visitor!.evaluate(() => (window as unknown as { events: { type: string }[] }).events.filter(e => e.type === 'pencil:completed').length)).toBe(1)
    const hostDom = await visitor.locator('body').innerText()
    expect(hostDom).not.toContain('Private answer')
    expect(visitor.url()).toBe(`${host.origin}/`)
    expect(await iframe.getAttribute('src')).toMatch(new RegExp(`/embed/${flow.slug}#pencil-embed=[a-f0-9]{32}&pencil-init=1$`))
    expect(await visitor.evaluate(() => (window as unknown as { events: unknown[] }).events)).not.toEqual([])
    const permitted = await visitor.evaluate(() => (window as unknown as { events: { type: string; detail: unknown }[] }).events)
    for (const event of permitted) {
      expect(['pencil:loaded', 'pencil:height', 'pencil:completed']).toContain(event.type)
      if (event.type === 'pencil:height') {
        expect(Object.keys(event.detail as object)).toEqual(['height'])
        expect(Number.isInteger((event.detail as { height: number }).height)).toBe(true)
      } else expect(event.detail).toBeNull()
    }
    const events = await visitor.evaluate(() => JSON.stringify((window as unknown as { events: unknown[] }).events))
    expect(events).not.toMatch(/answer|responseId|token|contact|Private/)
    expect([...new Set(requested)].sort()).toEqual([host.origin, origin].sort())
    expect(errors).toEqual([])
    // The network edge cancels top-level navigation, keeping the real host alive
    // so a replay can be sent through the same postMessage listener.
    const checkout={url:'https://checkout.stripe.com/c/pay/synthetic-pencil-2',sessionId:'synthetic-pencil-2'}
    await child.evaluate(checkout=>{
      const challenge=new URLSearchParams(location.hash.slice(1)).get('pencil-embed')!
      parent.postMessage({type:'pencil:checkout',challenge,...checkout},'*')
    },checkout)
    await expect.poll(()=>checkoutAttempts.length).toBe(1)
    await expect.poll(()=>visitor!.evaluate(()=>(window as unknown as {events:{type:string}[]}).events.filter(event=>event.type==='pencil:checkout').length)).toBe(1)
    const replayBarrier=crypto.randomUUID()
    await child.evaluate(({checkout,barrier})=>{
      const challenge=new URLSearchParams(location.hash.slice(1)).get('pencil-embed')!
      for(const url of [checkout.url,checkout.url+'?replayed=1'])parent.postMessage({type:'pencil:checkout',challenge,url,sessionId:checkout.sessionId},'*')
      parent.postMessage({type:'test:message-barrier',barrier},'*')
    },{checkout,barrier:replayBarrier})
    await expect.poll(()=>visitor!.evaluate(barrier=>(window as unknown as {messages:{type?:string;barrier?:string}[]}).messages.some(message=>message.type==='test:message-barrier'&&message.barrier===barrier),replayBarrier)).toBe(true)
    expect(checkoutAttempts).toEqual([checkout.url])
    expect(await visitor.evaluate(()=>(window as unknown as {events:{type:string;detail:unknown}[]}).events.filter(event=>event.type==='pencil:checkout'))).toEqual([{type:'pencil:checkout',detail:checkout}])
    expect(visitor.url()).toBe(`${host.origin}/`)
    expect(await visitor.locator('body').innerText()).not.toContain('Private answer')
    let forwardedResponses = 0
    for (const [mode, trigger] of [['full-page','click'],['popup','delay'],['popover','scroll'],['slider','exit'],['side-tab','click']]) {
      const modalHost = await nativeHost(snippet.replace('<script ', `<script data-pencil-forward="utm_campaign" data-pencil-mode="${mode}" data-pencil-trigger="${trigger}" data-pencil-delay="0" data-pencil-scroll="25" `))
      const modal = await visitorContext.newPage()
      try {
        await modal.setViewportSize(info.project.name === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 })
        await modal.context().newCDPSession(modal).then(session => session.send('Emulation.setCPUThrottlingRate', { rate: 4 }))
        expect((await page.request.put('/api/app/workspace', { headers, data: { ...workspace, embedAllowedOrigins: [host.origin, modalHost.origin] } })).status()).toBe(200)
        await modal.goto(modalHost.origin + '/landing?utm_campaign=spring')
        await expect(modal.getByRole('button', { name: 'Open form', exact: true })).toBeVisible()
        if (trigger === 'click') await modal.getByRole('button', { name: 'Open form', exact: true }).click()
        if (trigger === 'scroll') await modal.evaluate(() => { document.body.style.minHeight = '3000px'; scrollTo(0, 1500) })
        if (trigger === 'exit') await modal.evaluate(() => document.dispatchEvent(new MouseEvent('mouseout', { clientY: -1, relatedTarget: null })))
        await expect(modal.getByRole('dialog', { name: 'Feedback form', exact: true })).toBeVisible()
        const embedded = modal.frameLocator('iframe')
        await expect(embedded.getByRole('radio', { name: 'Great', exact: true })).toBeVisible()
        await embedded.getByRole('radio', { name: 'Great', exact: true }).click()
        await embedded.getByRole('button', { name: 'Continue', exact: true }).click()
        await embedded.getByRole('textbox', { name: 'What could we do better?' }).fill('Private modal response')
        await embedded.getByRole('button', { name: 'Submit response', exact: true }).click()
        await expect(embedded.getByRole('heading', { name: 'Thank you. Your response has been received.' })).toBeVisible()
        await expect.poll(() => modal.evaluate(() => (window as unknown as { events: { type: string }[] }).events.some(event => event.type === 'pencil:completed'))).toBe(true)
        const modalEvents = await modal.evaluate(() => (window as unknown as { events: { type: string; detail: unknown }[] }).events)
        for (const event of modalEvents) expect(['pencil:loaded','pencil:height','pencil:completed']).toContain(event.type)
        expect(JSON.stringify(modalEvents)).not.toMatch(/answer|responseId|token|Private modal/)
        expect(await modal.locator('iframe').getAttribute('src')).not.toContain('utm_campaign')
        const exported = await page.request.post('/api/app/backup/export', { headers, data: {} })
        expect(exported.status()).toBe(200)
        const archive = await exported.json()
        const responses = archive.payload.tables.find((table: any) => table.name === 'responses')
        const revisionColumn = responses.columns.indexOf('revision_id'), contextColumn = responses.columns.indexOf('response_context_json')
        const campaigns = responses.rows.filter((row: any[]) => row[revisionColumn].value === draft.revision.id && JSON.parse(row[contextColumn].value).hidden?.['synthetic-pencil-campaign'] === 'spring')
        expect(campaigns).toHaveLength(++forwardedResponses)
        expect(await modal.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await modal.screenshot({ path: info.outputPath(`${mode}-completed.png`), fullPage: true })
        await modal.getByRole('button', { name: 'Close form', exact: true }).click()
        await modal.getByRole('button', { name: 'Open form', exact: true }).click()
        await expect(modal.getByRole('dialog')).toBeHidden()
        await modal.reload()
        await modal.getByRole('button', { name: 'Open form', exact: true }).click()
        await expect(modal.locator('iframe')).toHaveCount(0)
      } finally { await modal.close(); await modalHost.close() }
    }
    await proveWordpressEmbed(page, browser, info, flow, draft.revision.id, workspace, host.origin)
    for (const referer of ['https://hostile.invalid/page', `${host.origin}.hostile.invalid/page`, '']) {
      const refused = await page.request.get(`/embed.js?flow=${flow.slug}`, { headers: { Referer: referer } })
      expect(refused.status()).toBe(403)
      expect(await refused.text()).not.toContain('createElement')
      expect((await page.request.get(`/embed/${flow.slug}`, { headers: { Referer: referer, 'Sec-Fetch-Dest': 'iframe' } })).status()).toBe(403)
    }
  } finally {
    await visitor?.close(); await visitorContext?.close(); await host.close()
    await page.request.put('/api/app/workspace', { headers, data: workspace })
  }
})
