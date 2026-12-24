import { createRequire } from 'node:module'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { unstable_splitSqlQuery } from 'wrangler'
import { navigated } from './business-open.mjs'

const require = createRequire(import.meta.url)
const { Miniflare } = createRequire(require.resolve('wrangler/package.json'))('miniflare')

// Load production modules unchanged. Observe fetch options without altering
// them or its result; only the external relay returns a test response.
async function loadBuild(directory) {
  const root = resolve(directory, 'dist/server')
  const config = JSON.parse(await readFile(join(root, 'wrangler.json'), 'utf8'))
  const modules = {}
  for (const name of await readdir(root, { recursive: true })) {
    if (name.endsWith('.js')) modules[name] = { type: 'esm', contents: await readFile(join(root, name), 'utf8') }
  }
  modules['mail-observer.mjs'] = { type: 'esm', contents: `
    import worker from './${config.main}';
    const navigated = ${navigated};
    const realFetch = globalThis.fetch.bind(globalThis), redirects = [];
    globalThis.fetch = (input, init) => {
      redirects.push(init?.redirect ?? null);
      return realFetch(input, init);
    };
    // A scenario that spans days names its own time. The Worker and its local
    // database then read that clock, never the machine's. It stands still until
    // the scenario moves it: if it ran on during a request, a slow one could
    // start an order in the next second, after the end the scenario expects.
    const RealDate = Date;
    let clock;
    const now = () => clock;
    const setClock = (time, env) => {
      if (!time) return env;
      clock = Number(time);
      globalThis.Date = new Proxy(RealDate, {
        construct: (target, args, self) => Reflect.construct(target, args.length ? args : [now()], self),
        get: (target, key) => key === 'now' ? now : Reflect.get(target, key),
      });
      const sql = query => query.replaceAll("'now'", "'" + new Date().toISOString() + "'").replaceAll('unixepoch()', String(Math.floor(clock / 1000)));
      return { ...env, DB: new Proxy(env.DB, { get: (db, key) => key === 'prepare' ? query => db.prepare(sql(query))
        : typeof db[key] === 'function' ? db[key].bind(db) : db[key] }) };
    };
    export default { ...worker, async scheduled(controller, env, execution) {
      return worker.scheduled(controller, clock === undefined ? env : setClock(controller.scheduledTime, env), execution);
    }, async fetch(request, env, execution) {
      env = setClock(request.headers.get('X-Test-Clock'), env);
      if (new URL(request.url).pathname === '/__test/fetch-options') return Response.json(redirects);
      // Let each request's real background dispatch finish before the caller
      // changes the relay response for the next scenario.
      const pending = [];
      const response = await worker.fetch(navigated(request), env, {
        waitUntil(promise) { pending.push(promise); execution.waitUntil(promise); },
        passThroughOnException() { execution.passThroughOnException(); },
        props: execution.props,
      });
      await Promise.all(pending);
      return response;
    } };
  ` }
  return { root, config, modules, assets: resolve(directory, 'dist/client') }
}

export async function emittedWorker(bindings, outbound, directory = '.') {
  const build = await loadBuild(directory)
  const state = await mkdtemp(join(tmpdir(), 'pencil-managed-mail-'))
  const start = (bindings, { root, config, modules, assets }) => new Miniflare({ cf: false, upstream: bindings.APP_ORIGIN, resourcePersistencePath: state, workers: [{
    config: { type: 'worker', name: 'pencil-managed-mail', compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      manifest: { mainModule: 'mail-observer.mjs', modulesRoot: root, modules },
      env: { ...Object.fromEntries(Object.entries(bindings).map(([name, value]) => [name, { type: 'text', value }])),
        DB: { type: 'd1', id: 'pencil-managed-mail' }, FORM_ASSETS: { type: 'r2', name: 'pencil-managed-form-assets' }, ASSETS: { type: 'assets' } },
      assets: { directory: assets, runWorkerFirst: true, hasUserWorker: true },
    },
    dev: { outboundService: { type: 'fetcher', handler: outbound } },
  }] })
  function open(settings, current) {
    const runtime = start(settings, current)
    const dispose = runtime.dispose.bind(runtime)
    runtime.dispose = async () => { try { await dispose() } finally { await rm(state, { recursive: true, force: true }) } }
    runtime.restart = async (next = settings, source) => {
      await dispose()
      return open(next, source ? await loadBuild(source) : current)
    }
    return runtime
  }
  const runtime = open(bindings, build)
  try {
    const db = await runtime.getD1Database('DB')
    const migrations = resolve(directory, 'migrations/core')
    for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      const queries = unstable_splitSqlQuery(await readFile(join(migrations, name), 'utf8'))
      await db.batch(queries.map(query => db.prepare(query)))
    }
    return runtime
  } catch (error) { await runtime.dispose(); throw error }
}
