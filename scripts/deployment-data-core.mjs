import { assertInitialized, initializedReplacement } from './deployment-data-initialized.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { classify, sanitize, refuseAuthorization } from './deployment-data-policy.mjs';
import { refuseDevRows } from './deployment-data-dev.mjs';
import { checkedLedger, ledger, kitLedger, kitLedgerSQL, hashedLedger, hashedLedgerSQL, platformLedger, platformLedgerSQL, keepsHistory, ledgerDefinition, sameLedger, validateLedger } from './deployment-data-ledger.mjs';
import { failure } from './deployment-data-errors.mjs';
import { canonicalSchema } from './deployment-data-schema.mjs';
import { productSchemaNames, schemaQuery } from './deployment-data-sql.mjs';
import { tableRows } from './deployment-data-values.mjs';
import { archiveObject, objectBytes, requireObjectReferences } from './deployment-data-objects.mjs';
export { failure } from './deployment-data-errors.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const hash = value => createHash('sha256').update(value).digest('hex');
export const quote = name => `"${name.replaceAll('"', '""')}"`;
export const cell = z.discriminatedUnion('type', [
  z.object({ type: z.literal('null') }).strict(),
  z.object({ type: z.literal('integer'), value: z.string().regex(/^-?(?:0|[1-9]\d*)$/) }).strict(),
  z.object({ type: z.literal('real'), value: z.number().finite() }).strict(),
  z.object({ type: z.literal('text'), value: z.string() }).strict(),
  z.object({ type: z.literal('blob'), value: z.string().regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/) }).strict(),
]);
const tableSchema = z.object({ name: z.string(), columns: z.array(z.string()), rows: z.array(z.array(cell)) }).strict();
const payloadSchema = z.object({
  format: z.literal('runeditrun/pencil-local-data.v1'),
  migrations: z.array(z.object({ name: z.string(), sha256: z.string() }).strict()),
  schema: z.string(),
  d1Migrations: tableSchema,
  tables: z.array(tableSchema),
  objects: z.array(archiveObject).optional(),
}).strict();
export const archiveSchema = z.object({ payload: payloadSchema, sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();

export function migrations() {
  const directory = join(root, 'migrations/core');
  return readdirSync(directory).filter(name => name.endsWith('.sql')).sort().map(name => ({ name, sql: readFileSync(join(directory, name), 'utf8') }));
}

export function initialize(database, history = ledger) {
  initializeFromRows(database, history, migrations());
}
function initializeFromRows(database, history, rows) {
  const { table } = ledgerDefinition(history);
  if (table === kitLedger || table === hashedLedger) {
    database.exec(table === kitLedger ? kitLedgerSQL : hashedLedgerSQL);
    for (const migration of rows) {
      database.exec(migration.sql);
      database.prepare(`INSERT INTO ${table.name} (name,sha256,state) VALUES (?,?,'applied')`).run(migration.name, hash(migration.sql));
    }
    return;
  }
  if (table === platformLedger) {
    database.exec(platformLedgerSQL);
    for (const migration of rows) {
      database.exec(migration.sql);
      database.prepare('INSERT INTO rer_migrations (name,sha256) VALUES (?,?)').run(migration.name, hash(migration.sql));
    }
    return;
  }
  database.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)');
  for (const migration of rows) {
    database.exec(migration.sql);
    database.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(migration.name);
  }
}

export function metadata() { return migrations().map(({ name, sql }) => ({ name, sha256: hash(sql) })); }
// Cache only compilation of trusted migration bytes into reference metadata.
// Actual databases, archive rows, ledger observations and validation results
// never enter this cache. Each lookup re-reads and hashes current source bytes.
let referenceMigrationDigest;
const referenceMetadata = new Map();
export function trustedReferenceMetadata(history = ledger) {
  const definition = ledgerDefinition(history);
  const rows = migrations();
  const recorded = rows.map(({name,sql}) => ({name,sha256:hash(sql)}));
  const digest = hash(JSON.stringify(recorded));
  if (digest !== referenceMigrationDigest) {
    referenceMetadata.clear();
    referenceMigrationDigest = digest;
  }
  const key = JSON.stringify({table:definition.table,shape:definition.shape});
  if (!referenceMetadata.has(key)) {
    const db = new DatabaseSync(':memory:');
    try {
      // The cache key and reference SQL use the same captured byte snapshot.
      initializeFromRows(db, definition.table, rows);
      const tables = inventory(db);
      const trusted = {
        schema: db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY type,name").all(),
        foreignKeys: Object.fromEntries([definition.table,...tables].map(table => [table.name,db.prepare(`PRAGMA foreign_key_list(${quote(table.name)})`).all()])),
      };
      referenceMetadata.set(key, {migrations:recorded,tables,schema:schema(db),trusted});
    } finally { db.close(); }
  }
  // Consumers may assemble archive/staging metadata without mutating the cache.
  return structuredClone(referenceMetadata.get(key));
}
// Validation starts every archive from a fresh database with all migrations applied. Apply them once per migration
// snapshot and ledger shape into a memory template and copy it with VACUUM INTO. Like the reference cache above, it
// holds only compiled trusted migration bytes, each lookup re-reads and hashes the current source, and no archive row,
// observation or result ever enters it.
let templateMigrationDigest;
const initializedTemplates = new Map();
export function initializedCopy(path, history = ledger) {
  const definition = ledgerDefinition(history);
  const rows = migrations();
  const digest = hash(JSON.stringify(rows.map(({name,sql}) => ({name,sha256:hash(sql)}))));
  if (digest !== templateMigrationDigest) {
    for (const template of initializedTemplates.values()) template.close();
    initializedTemplates.clear();
    templateMigrationDigest = digest;
  }
  const key = JSON.stringify({table:definition.table,shape:definition.shape});
  if (!initializedTemplates.has(key)) {
    const template = new DatabaseSync(':memory:');
    try { initializeFromRows(template, definition.table, rows); } catch (error) { template.close(); throw error; }
    initializedTemplates.set(key, template);
  }
  initializedTemplates.get(key).exec(`VACUUM INTO '${path.replaceAll("'", "''")}'`);
}
export function schema(database) {
  return JSON.stringify(database.prepare(schemaQuery).all());
}
export function canonicalDatabaseSchema(database) {
  return canonicalSchema(JSON.parse(schema(database)), trustedReferenceMetadata().schema);
}
export function inventory(database) {
  return database.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table' AND ${productSchemaNames} ORDER BY name`).all().map(({ name }) => ({ name, columns: database.prepare(`PRAGMA table_xinfo(${quote(name)})`).all().filter(column => column.hidden === 0).map(column => column.name) }));
}
export function encode(value) {
  if (value === null) return { type: 'null' };
  if (typeof value === 'bigint') return { type: 'integer', value: value.toString() };
  if (typeof value === 'number' && Number.isFinite(value)) return { type: 'real', value };
  if (typeof value === 'string') return { type: 'text', value };
  if (value instanceof Uint8Array) return { type: 'blob', value: Buffer.from(value).toString('base64') };
  throw failure('UNSUPPORTED_VALUE', 'Unsupported SQLite value in deployment data.');
}
export function decode(value) {
  if (value.type === 'null') return null;
  if (value.type === 'integer') {
    const number = BigInt(value.value);
    if (number < -(1n << 63n) || number > (1n << 63n) - 1n) throw failure('INVALID_VALUE', 'Integer exceeds SQLite range.');
    return number;
  }
  if (value.type === 'blob') return Buffer.from(value.value, 'base64');
  return value.value;
}
export function readTable(database, table) {
  const rows = [...tableRows(database, table)];
  rows.sort((a, b) => { const left = JSON.stringify(a), right = JSON.stringify(b); return left < right ? -1 : left > right ? 1 : 0; });
  return { ...table, rows };
}

export function populate(database, archive, { existing = false } = {}) {
  database.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE');
  try {
    const history = checkedLedger(database);
    if (existing) assertEmpty(database, archive);
    else assertInitialized(database, inventory(database));
    const kept = keepsHistory(archive.payload.d1Migrations);
    if (kept) keptHistory(database, history, archive);
    else database.exec(`DELETE FROM ${quote(archive.payload.d1Migrations.name)}`);
    const triggers = database.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger'").all();
    for (const trigger of triggers) database.exec(`DROP TRIGGER ${quote(trigger.name)}`);
    for (const statement of initializedReplacement(archive.payload.tables)) database.exec(statement.sql);
    for (const table of kept ? archive.payload.tables : [archive.payload.d1Migrations, ...archive.payload.tables]) {
      const insert = database.prepare(`INSERT INTO ${quote(table.name)} (${table.columns.map(quote).join(',')}) VALUES (${table.columns.map(() => '?').join(',')})`);
      for (const row of table.rows) insert.run(...row.map(decode));
    }
    for (const trigger of triggers) database.exec(trigger.sql);
    integrity(database);
    database.exec('COMMIT; PRAGMA foreign_keys = ON');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}

// Restore writes no ledger rows here: the destination must already hold exactly the committed history.
export function keptHistory(database, history, archive) {
  if (!sameLedger(history, archive.payload.d1Migrations)) throw failure('MIGRATION_MISMATCH', 'Destination uses a different migration controller.');
  validateLedger(archive.payload.d1Migrations, metadata());
  validateLedger(readTable(database, history), metadata());
}
export function integrity(database) {
  if (database.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' || database.prepare('PRAGMA foreign_key_check').get()) throw failure('INTEGRITY_FAILURE', 'Database integrity or foreign-key check failed.');
}
export function snapshot(database) {
  database.exec('BEGIN');
  try {
    const ledger = checkedLedger(database);
    integrity(database);
    const tables = inventory(database).map(table => { classify(table); return sanitize(readTable(database, table)); });
    const d1Migrations = readTable(database, ledger);
    const payload = { format: 'runeditrun/pencil-local-data.v1', migrations: metadata(), schema: canonicalDatabaseSchema(database), d1Migrations, tables };
    database.exec('COMMIT');
    return { payload, sha256: hash(JSON.stringify(payload)) };
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}

export function validate(archive) {
  const parsed = archiveSchema.parse(archive);
  const objects = new Map();
  if (parsed.payload.objects !== undefined && !parsed.payload.objects.length) throw failure('CONTENT_MISMATCH', 'An empty attachment inventory must be omitted.');
  for (const object of parsed.payload.objects ?? []) {
    if (objects.has(object.key) || !object.key.endsWith('/' + createHash('sha256').update(object.mime + '\0').update(objectBytes(object)).digest('hex'))) throw failure('CONTENT_MISMATCH', 'Archive attachment checksum or inventory mismatch.');
    objects.set(object.key,object);
  }
  requireObjectReferences(parsed.payload.tables,objects);
  if (hash(JSON.stringify(parsed.payload)) !== parsed.sha256) throw failure('CONTENT_MISMATCH', 'Archive content digest mismatch.');
  if (JSON.stringify(parsed.payload.migrations) !== JSON.stringify(metadata())) throw failure('MIGRATION_MISMATCH', 'Archive requires a different committed migration history.');
  const expected = new DatabaseSync(':memory:');
  try {
    initialize(expected, parsed.payload.d1Migrations);
    if (parsed.payload.schema !== schema(expected)) throw failure('SCHEMA_MISMATCH', 'Archive schema differs from the committed Pencil schema.');
    if (JSON.stringify(parsed.payload.tables.map(({ name, columns }) => ({ name, columns }))) !== JSON.stringify(inventory(expected))) throw failure('INVENTORY_MISMATCH', 'Archive table/column inventory differs from the committed Pencil schema.');
    const ledger = parsed.payload.d1Migrations;
    validateLedger(ledger, metadata());
    for (const table of [ledger, ...parsed.payload.tables]) for (const row of table.rows) {
      if (row.length !== table.columns.length) throw failure('INVALID_ROW', 'Archive row width differs from its table.');
      row.forEach(decode);
    }
    parsed.payload.tables.forEach(table => { classify(table); refuseAuthorization(table, table.rows); refuseDevRows(table, table.rows); if (JSON.stringify(sanitize(table)) !== JSON.stringify(table)) throw failure('PRIVATE_CREDENTIAL', 'Archive contains excluded plaintext credentials.'); });
    populate(expected, parsed);
    const restored = snapshot(expected).payload;
    if (parsed.payload.objects !== undefined) restored.objects = parsed.payload.objects;
    if (hash(JSON.stringify(restored)) !== parsed.sha256) throw failure('CONTENT_MISMATCH', 'Archive values do not round-trip through the committed schema.');
    return parsed;
  } finally { expected.close(); }
}

export function assertEmpty(database, archive) {
  const ledger = checkedLedger(database);
  if (canonicalDatabaseSchema(database) !== archive.payload.schema) throw failure('SCHEMA_MISMATCH', 'Destination schema differs; apply all migrations first.');
  validateLedger(readTable(database, ledger), metadata());
  if (!sameLedger(ledger, archive.payload.d1Migrations)) throw failure('MIGRATION_MISMATCH', 'Destination uses a different migration controller.');
  assertInitialized(database, inventory(database));
}
export function summary(archive) {
  return { format: archive.payload.format, sha256: archive.sha256, tables: archive.payload.tables.length, records: archive.payload.tables.reduce((total, table) => total + table.rows.length, 0), effectsDispatched: false };
}
