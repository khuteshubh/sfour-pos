/** Run against a snapshot only. Usage: node apps/server/tests/business-migration.cjs <existing.db> */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../..');
const cli = path.join(root, 'node_modules/prisma/build/index.js');
const schema = path.join(root, 'apps/server/prisma/schema.prisma');
const source = process.argv[2] && path.resolve(process.argv[2]);
if (!source || !fs.statSync(source, { throwIfNoEntry: false })?.isFile()) {
  throw new Error('Supply an existing SQLite database path.');
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sfour-migration-test-'));
const snapshot = path.join(dir, 'copy.db');
const url = p => 'file:' + p.split(path.sep).join('/');
function run(args, database, input) {
  const result = spawnSync(process.execPath, [cli, ...args, '--schema', schema], {
    cwd: root, env: { ...process.env, DATABASE_URL: url(database) },
    input, encoding: 'utf8'
  });
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.message || result.stderr || result.stdout);
  }
}
async function inspect(database) {
  const db = new PrismaClient({ datasources: { db: { url: url(database) } } });
  try {
    const integrity = await db.$queryRawUnsafe('PRAGMA integrity_check');
    assert.equal(Object.values(integrity[0])[0], 'ok');
    assert.deepEqual(await db.$queryRawUnsafe('PRAGMA foreign_key_check'), []);
    const tables = await db.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '_prisma_migrations'"
    );
    const counts = {};
    for (const { name } of tables) {
      const quoted = '"' + name.replace(/"/g, '""') + '"';
      const rows = await db.$queryRawUnsafe('SELECT COUNT(*) AS n FROM ' + quoted);
      counts[name] = String(rows[0].n);
    }
    return counts;
  } finally { await db.$disconnect(); }
}
(async () => {
  // VACUUM INTO also captures committed WAL contents.
  run(['db', 'execute', '--stdin'], source, "VACUUM INTO '" + snapshot.replace(/'/g, "''") + "';");
  const before = await inspect(snapshot);
  run(['migrate', 'deploy'], snapshot);
  const after = await inspect(snapshot);
  for (const [table, count] of Object.entries(before)) assert.equal(after[table], count, table);
  const db = new PrismaClient({ datasources: { db: { url: url(snapshot) } } });
  try {
    const profile = await db.businessProfile.findUnique({ where: { id: 1 } });
    assert.ok(['GENERAL', 'DAIRY', 'SUPERMARKET'].includes(profile?.businessType));
    assert.equal(await db.featureFlag.count(), 9);
    console.log('Migration verified. Business type:', profile.businessType, 'Copy:', snapshot);
  } finally { await db.$disconnect(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
