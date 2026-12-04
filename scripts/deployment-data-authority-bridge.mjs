import { failure } from './deployment-data-errors.mjs';
import { validateLedger } from './deployment-data-ledger.mjs';

const authorityMigration = '0083_local_mail_authority.sql';
const authorityTable = 'oa_local_mail_authority';
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const sortedRows = rows => rows.sort((left, right) => {
  const a = JSON.stringify(left), b = JSON.stringify(right);
  return a < b ? -1 : a > b ? 1 : 0;
});

export function previousMailAuthorityArchive(reference) {
  const migration = reference.migrations.at(-1);
  if (migration?.name !== authorityMigration) return undefined;
  return {
    migrations: reference.migrations.slice(0, -1),
    tables: reference.tables.filter(table => table.name !== authorityTable),
    schema: JSON.stringify(JSON.parse(reference.schema).filter(entry => entry.tbl_name !== authorityTable)),
  };
}

// Use only the exact preceding schema and history. The new table comes from the
// committed migration, starts empty and cannot carry a witness from an archive.
export function bridgeMailAuthorityArchive(payload, reference, previous = previousMailAuthorityArchive(reference)) {
  if (!previous || !same(payload.migrations, previous.migrations)) return payload;
  if (payload.schema !== previous.schema) throw failure('SCHEMA_MISMATCH', 'The older archive schema differs from committed Pencil migrations.');
  const inventory = payload.tables.map(({ name, columns }) => ({ name, columns }));
  if (!same(inventory, previous.tables)) throw failure('INVENTORY_MISMATCH', 'The older archive table inventory differs from committed Pencil migrations.');
  validateLedger(payload.d1Migrations, previous.migrations);
  const archived = new Map(payload.tables.map(table => [table.name, table]));
  const migration = reference.migrations.at(-1);
  const ledger = payload.d1Migrations;
  const cell = value => ({ type: 'text', value });
  const newValues = {
    name: cell(migration.name), sha256: cell(migration.sha256), state: cell('applied'),
  };
  if (ledger.columns[0] === 'id') {
    const maxId = ledger.rows.reduce((max, row) => BigInt(row[0].value) > max ? BigInt(row[0].value) : max, 0n);
    if (maxId >= (1n << 63n) - 1n) throw failure('MIGRATION_MISMATCH', 'The migration ledger has exhausted its row identifiers.');
    newValues.id = { type: 'integer', value: String(maxId + 1n) };
    newValues.applied_at = cell(new Date().toISOString().slice(0, 19).replace('T', ' '));
  }
  const d1Migrations = { ...ledger, rows: sortedRows([...ledger.rows, ledger.columns.map(column => newValues[column])]) };
  validateLedger(d1Migrations, reference.migrations);
  return {
    ...payload, migrations: reference.migrations, schema: reference.schema, d1Migrations,
    tables: reference.tables.map(table => archived.get(table.name) ?? { ...table, rows: [] }),
  };
}
