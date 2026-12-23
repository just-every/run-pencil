// The built Worker, unchanged, on a local D1/R2 store that survives restarts. Only its clock is ours.
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const require = createRequire(process.env.REPO + '/package.json')
const { Miniflare } = createRequire(require.resolve('wrangler/package.json'))('miniflare')
const { unstable_splitSqlQuery } = require('wrangler')

const shim = main => `
import worker from './${main}';
const RealDate = Date;
let shift = 0;
const now = () => RealDate.now() + shift;
const setClock = (time, env) => {
  shift = Number(time) - RealDate.now();
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, self) => Reflect.construct(target, args.length ? args : [now()], self),
    get: (target, key) => key === 'now' ? now : Reflect.get(target, key),
  });
  const sql = query => query.replaceAll("'now'", "'" + new Date().toISOString() + "'").replaceAll('unixepoch()', String(Math.floor(now() / 1000)));
  return { ...env, DB: new Proxy(env.DB, { get: (db, key) => key === 'prepare' ? query => db.prepare(sql(query)) : typeof db[key] === 'function' ? db[key].bind(db) : db[key] }) };
};
export default { ...worker,
  scheduled(controller, env, execution) { return worker.scheduled(controller, setClock(controller.scheduledTime, env), execution) },
  fetch(request, env, execution) {
    const headers = new Headers(request.headers), time = headers.get('X-Rig-Clock');
    headers.delete('X-Rig-Clock');
    return worker.fetch(new Request(request, { headers }), setClock(time, env), execution);
  } };`

export async function startWorker({ build, state, bindings, outbound }) {
  const root = resolve(build, 'dist/server')
  const config = JSON.parse(await readFile(join(root, 'wrangler.json'), 'utf8')), modules = {}
  for (const name of await readdir(root, { recursive: true })) if (name.endsWith('.js')) modules[name] = { type: 'esm', contents: await readFile(join(root, name), 'utf8') }
  modules['rig-clock.mjs'] = { type: 'esm', contents: shim(config.main) }
  await mkdir(state, { recursive: true })
  const runtime = new Miniflare({ cf: false, host: '127.0.0.1', upstream: bindings.APP_ORIGIN, resourcePersistencePath: join(state, 'store'), workers: [{
    config: { type: 'worker', name: 'pencil', compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
      manifest: { mainModule: 'rig-clock.mjs', modulesRoot: root, modules },
      env: { ...Object.fromEntries(Object.entries(bindings).map(([name, value]) => [name, { type: 'text', value }])),
        DB: { type: 'd1', id: 'pencil' }, FORM_ASSETS: { type: 'r2', name: 'pencil-assets' }, ASSETS: { type: 'assets' } },
      assets: { directory: resolve(build, 'dist/client'), runWorkerFirst: true, hasUserWorker: true } },
    dev: { outboundService: { type: 'fetcher', handler: outbound } } }] })
  const db = await runtime.getD1Database('DB'), done = join(state, 'migrated.json')
  const applied = existsSync(done) ? JSON.parse(await readFile(done, 'utf8')) : []
  for (const name of (await readdir(join(build, 'migrations/core'))).filter(name => name.endsWith('.sql') && !applied.includes(name)).sort()) {
    await db.batch(unstable_splitSqlQuery(await readFile(join(build, 'migrations/core', name), 'utf8')).map(query => db.prepare(query)))
    applied.push(name)
  }
  await writeFile(done, JSON.stringify(applied))
  return { runtime, db, url: (await runtime.ready).origin }
}
