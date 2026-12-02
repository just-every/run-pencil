import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { databasePath } from './state.mjs';

const run = promisify(execFile);
const stateDirectory = '.wrangler/state';
function migrationCommand(root, state = stateDirectory) {
 const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
 return [process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state, '--config', 'wrangler.jsonc'],
  { cwd: root, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG: 'warn' } }];
}

async function pendingMigrations(root, path) {
 const files = (await readdir(join(root, 'migrations', 'core'))).filter(name => name.endsWith('.sql')).sort();
 const db = new DatabaseSync(path, { readOnly: true });
 try {
  const ledger = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='d1_migrations'").get();
  const applied = new Set(ledger ? db.prepare('SELECT name FROM d1_migrations').all().map(row => row.name) : []);
  return files.filter(name => !applied.has(name));
 } finally { db.close(); }
}

export async function migrateLocal({ root, demo }) {
 // A demo owns a separate state directory and must apply the complete history there.
 const path = demo ? undefined : await databasePath(root);
 if (path && !(await pendingMigrations(root, path)).length) return;
 return migrationCommand(root, demo?.state);
}

// Preview does not run the lifecycle migration hook. Use the same source inventory
// for pending migrations and confirm the ledger before serving the app.
export async function applyPendingMigrations({ root, demo }) {
 if (demo) return true;
 const path = await databasePath(root);
 if (!path) return true;
 const pending = await pendingMigrations(root, path);
 if (!pending.length) return true;
 process.stderr.write(`Applying ${pending.length} pending migration${pending.length === 1 ? '' : 's'} to this install before serving: ${pending.join(', ')}\n`);
 try {
  const [command, args, options] = migrationCommand(root);
  await run(command, args, { ...options, maxBuffer: 16 * 1024 * 1024 });
 } catch (error) {
  process.stderr.write(`The pending migrations could not be applied (${String(error.stderr || error.message).trim().split('\n').at(-1)}). Export, then run rer setup.\n`);
  return false;
 }
 return (await pendingMigrations(root, path)).length === 0;
}
