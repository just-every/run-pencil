// Serves the built browser-test Worker on one port: node built-worker-server.mjs CONFIG PORT STATE.
// `wrangler dev` puts a second Worker in front and reuses its idle connections. When one closes during the next POST, that POST
// answers 500 "Network connection lost", although Pencil never saw it. Here every request gets its own connection to the same
// runtime, bindings and stored state. A failed connection still fails the request: nothing is ever sent again.
import { readdir } from 'node:fs/promises'
import { createServer, request as send } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream'
import { unstable_getMiniflareWorkerOptions } from 'wrangler'

const require = createRequire(import.meta.url)
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare')
const [config, port, state] = process.argv.slice(2)
const { workerOptions: { modulesRules: _rules, ...settings }, main } = unstable_getMiniflareWorkerOptions(resolve(config))
const root = dirname(resolve(config))
const scripts = (await readdir(root, { recursive: true })).filter(name => name.endsWith('.js')).map(name => join(root, name)).filter(path => path !== main)
const runtime = new Miniflare(convertV4MiniflareOptions({
  host: '127.0.0.1', port: 0, cf: false, logRequests: false,
  // The folder `wrangler d1 migrations apply --persist-to STATE` has just filled.
  resourcePersistencePath: resolve(state, 'v3'),
  workers: [{ ...settings, name: 'pencil-browser', modulesRoot: root, modules: [main, ...scripts].map(path => ({ type: 'ESModule', path })) }],
}))
const worker = await runtime.ready

const front = createServer((incoming, outgoing) => {
  const upstream = send({ host: worker.hostname, port: worker.port, path: incoming.url, method: incoming.method, agent: false, headers: { ...incoming.headers, connection: 'close' } }, answer => {
    const headers = answer.rawHeaders.flatMap((name, index, all) => index % 2 || name.toLowerCase() === 'connection' ? [] : [name, all[index + 1]])
    outgoing.writeHead(answer.statusCode, answer.statusMessage, headers)
    pipeline(answer, outgoing, () => {})
  })
  upstream.on('error', error => { if (!outgoing.closed) console.error(`Pencil browser server: ${incoming.method} ${incoming.url.split('?')[0]} lost its connection: ${error.message}`); outgoing.destroy() })
  outgoing.on('close', () => upstream.destroy())
  incoming.pipe(upstream)
})
// The caller decides when an idle connection ends, so it never reuses one that this side is closing.
front.keepAliveTimeout = 0
await new Promise((ready, reject) => { front.once('error', reject); front.listen(Number(port), '127.0.0.1', ready) })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
  front.close(); front.closeAllConnections()
  await runtime.dispose()
  process.exit(0)
})
