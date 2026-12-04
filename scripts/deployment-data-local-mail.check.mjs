import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { exportData, importRemote, initialize, restoreData } from './deployment-data.mjs';
import { hash, validate } from './deployment-data-core.mjs';
import { previousMailAuthorityArchive } from './deployment-data-authority-bridge.mjs';
import { fixture, sqliteTransport } from './deployment-data-test-helpers.mjs';

const proofTables = ['oa_local_mail_authority', 'oa_owner_mailboxes'];
const count = (database, table) => database.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
function residualProof(database, operator) {
  database.exec('PRAGMA foreign_keys=OFF');
  database.prepare('INSERT INTO oa_owner_mailboxes VALUES (?,?,?)').run(operator, 1, 'synthetic@example.test');
  database.prepare('INSERT INTO oa_local_mail_authority VALUES (?,?,?)').run(operator, 1, 'synthetic-consumed-proof');
  database.exec('PRAGMA foreign_keys=ON');
}

test('restoring the preceding schema clears only local mail proof and keeps consumed grant keys', async () => {
  const f = fixture(db => {
    db.prepare('INSERT INTO oc_owner_claims VALUES (1,?,?,?,?,?,?,?,?,1)')
      .run('old-grant', 'old-installation', 'operator@example.test', 100, 300, 200, 'operator', 'old-session');
    db.prepare('INSERT INTO oa_bootstrap VALUES (1,?,?)').run('operator', 200);
  });
  const hosted = new DatabaseSync(':memory:');
  try {
    f.db.prepare('INSERT INTO oc_idp_grants VALUES (?,?,?,?,?)')
      .run('https://idp.example.test', 'old-client', 'old-grant', 'old-subject', 'old-installation');
    residualProof(f.db, 'operator');
    exportData(f.source, f.archive);
    const current = JSON.parse(readFileSync(f.archive, 'utf8'));
    for (const name of proofTables) assert.deepEqual(current.payload.tables.find(table => table.name === name).rows, []);

    const legacy = structuredClone(current);
    const previous = previousMailAuthorityArchive(current.payload);
    Object.assign(legacy.payload, {
      migrations: previous.migrations,
      schema: previous.schema,
      tables: legacy.payload.tables.filter(table => table.name !== 'oa_local_mail_authority'),
    });
    const ledger = legacy.payload.d1Migrations;
    ledger.rows = ledger.rows.filter(row => row[ledger.columns.indexOf('name')].value !== '0083_local_mail_authority.sql');
    legacy.sha256 = hash(JSON.stringify(legacy.payload));
    const older = join(f.dir, 'older.rer');
    writeFileSync(older, JSON.stringify(legacy), { mode: 0o600 });
    assert.deepEqual(validate(legacy).payload.migrations, current.payload.migrations);

    const local = new DatabaseSync(f.target);
    try {
      for (const database of [local, hosted]) {
        initialize(database);
        // A disposable target can contain orphaned proof from an interrupted
        // older import. No destination owner or app records may be replaced.
        residualProof(database, 'residual-owner');
      }
      const transport = sqliteTransport(hosted, batch => {
        if (batch.some(({ sql }) => sql.startsWith('ALTER TABLE') && sql.includes(' RENAME TO '))) {
          throw new Error('synthetic publication failure');
        }
      });
      await assert.rejects(importRemote(older, transport.query), /synthetic publication failure/);
      for (const name of proofTables) assert.equal(count(hosted, name), 1);
      restoreData(older, f.target);
      await importRemote(older, sqliteTransport(hosted).query);
      for (const database of [local, hosted]) {
        for (const name of proofTables) assert.equal(count(database, name), 0);
        assert.equal(count(database, 'oc_owner_claims'), 1);
        assert.equal(count(database, 'oc_idp_grants'), 1);
        assert.throws(() => database.prepare('INSERT INTO oc_idp_grants VALUES (?,?,?,?,?)')
          .run('https://idp.example.test', 'other-client', 'old-grant', 'other-subject', 'other-installation'), /UNIQUE/);
        assert.equal(database.prepare('PRAGMA foreign_key_check').get(), undefined);
      }
    } finally { local.close(); }
  } finally { hosted.close(); f.db.close(); rmSync(f.dir, { recursive: true }); }
});
