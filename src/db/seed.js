'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { migrate } = require('./migrate');
const { openDb } = require('./index');

const SEEDS_DIR = path.resolve(__dirname, '..', '..', 'seeds');

/** Applies .sql seed files (idempotent INSERT OR IGNORE) inside a transaction. */
function seed(db = openDb()) {
  migrate(db);
  const files = fs
    .readdirSync(SEEDS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(SEEDS_DIR, file), 'utf8');
    db.transaction(() => db.exec(sql))();
  }
  return files;
}

if (require.main === module) {
  const db = openDb();
  const files = seed(db);
  console.log(`Applied seeds: ${files.join(', ')}`);
  db.close();
}

module.exports = { seed };
