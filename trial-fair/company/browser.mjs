// Phones and laptops for the invented people. One real Chromium, one signed-out context per person.
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
const { chromium } = createRequire(import.meta.url)('/opt/node-tools/node_modules/playwright')

export async function browsers({ dir, now, hosts, port, log }) {
  let browser
  const people = new Map()
  const launch = async () => browser ??= await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: [`--host-resolver-rules=${hosts.map(h => `MAP ${h} 127.0.0.1:${port}`).join(',')}`, '--no-proxy-server'] })
  async function open(person) {
    if (people.has(person)) return people.get(person)
    const file = join(dir, `browser-${person}.json`)
    const context = await (await launch()).newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'America/Chicago',
      extraHTTPHeaders: { 'X-Rig-Person': person }, ...(existsSync(file) && { storageState: file }) })
    await context.clock.install({ time: now() })
    const seat = { context, page: await context.newPage(), file, dialog: null }
    seat.page.setDefaultTimeout(8000)
    context.on('page', page => { page.setDefaultTimeout(8000); seat.page = page })
    context.on('dialog', async dialog => { seat.dialog = dialog.message(); await dialog.accept() })
    people.set(person, seat)
    return seat
  }
  const settle = async page => { await page.waitForLoadState('domcontentloaded').catch(() => {}); await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {}); await page.waitForTimeout(250) }
  const screen = async seat => {
    const snapshot = await seat.page.locator('body').ariaSnapshot().catch(error => 'The page cannot be read: ' + error.message.split('\n')[0])
    const said = seat.dialog; seat.dialog = null
    return `[${seat.page.url().replace(/(payment-key|token)=[^&]+/g, '$1=…')}]\n${said ? `(a browser message appeared and was accepted: ${said})\n` : ''}${snapshot}`
  }
  /** What a finger can hit: a control by its visible name, else the words themselves. */
  async function find(page, name, nth = 0) {
    for (const exact of [true, false]) for (const role of ['button', 'link', 'radio', 'checkbox', 'switch', 'tab', 'menuitem', 'option', 'combobox', 'textbox', 'spinbutton']) {
      const hit = page.getByRole(role, { name, exact })
      if (await hit.count() > nth && await hit.nth(nth).isVisible()) return hit.nth(nth)
    }
    for (const hit of [page.getByLabel(name), page.getByText(name, { exact: true }), page.getByText(name)]) if (await hit.count() > nth) return hit.nth(nth)
    throw Error(`Nothing on this page is called "${name}".`)
  }
  async function field(page, name, nth = 0) {
    for (const hit of [page.getByRole('textbox', { name, exact: true }), page.getByRole('spinbutton', { name, exact: true }), page.getByLabel(name, { exact: true }), page.getByRole('textbox', { name }), page.getByRole('spinbutton', { name }), page.getByLabel(name), page.getByPlaceholder(name), page.getByRole('combobox', { name })])
      if (await hit.count() > nth) return hit.nth(nth)
    throw Error(`No field on this page is called "${name}".`)
  }
  const commands = {
    open: async (seat, url) => { await seat.page.goto(url, { waitUntil: 'domcontentloaded' }) },
    read: async () => {},
    tap: async (seat, name, nth) => { const hit = await find(seat.page, name, Number(nth ?? 1) - 1); await hit.scrollIntoViewIfNeeded(); await hit.click({ timeout: 5000 }).catch(() => hit.click({ force: true, timeout: 3000 })) },
    type: async (seat, name, text, nth) => { await (await field(seat.page, name, Number(nth ?? 1) - 1)).fill(text ?? '') },
    pick: async (seat, name, option) => { await (await field(seat.page, name)).selectOption({ label: option }) },
    press: async (seat, key) => { await seat.page.keyboard.press(key) },
    back: async seat => { await seat.page.goBack() },
    reload: async seat => { await seat.page.reload() },
    shot: async (seat, path) => { await seat.page.screenshot({ path, fullPage: false }); seat.shot = path },
    upload: async (seat, name, path) => { await seat.page.getByLabel(name).setInputFiles(path) },
  }
  return {
    async run(person, command, args) {
      if (!commands[command]) return `Unknown command. Use: ${Object.keys(commands).join(', ')}`
      const seat = await open(person)
      await seat.context.clock.setSystemTime(now())
      let problem = ''
      try { await commands[command](seat, ...args) } catch (error) { problem = `(${error.message.split('\n')[0]})\n` }
      if (command === 'shot' && !problem) return 'Saved ' + args[0]
      await settle(seat.page)
      const text = problem + await screen(seat)
      await seat.context.storageState({ path: seat.file })
      log('browser', person, { command, args, url: seat.page.url().split('?')[0], screen: text })
      return text
    },
    async forget(person) { const seat = people.get(person); people.delete(person); await seat?.context.close() },
    async close() { await browser?.close() },
  }
}
