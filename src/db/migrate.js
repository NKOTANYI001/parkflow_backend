'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./index');

const MIGRATIONS_DIR = path.resolve(__dirname, '..', '..', 'migrations');

/** Applies pending .sql migrations in order, each inside a transaction. */
function migrate(db = openDb()) {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
  const applied = new Set(db.prepare('SELECT name FROM _migrations').all().map((r) => r.name));
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const run = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
    })();
    run.push(file);
  }
  return run;
}

if (require.main === module) {
  const db = openDb();
  const run = migrate(db);
  console.log(run.length ? `Applied migrations: ${run.join(', ')}` : 'No pending migrations');
  db.close();
}

module.exports = { migrate };
