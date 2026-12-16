'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const config = require('../config');

let instance = null;

/** Opens a connection with the integrity/performance pragmas enabled. */
function openDb(dbPath = config.dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (dbPath !== ':memory:') db.pragma('journal_mode = WAL');
  return db;
}

/** Shared lazy connection for the running application. */
function getDb() {
  if (!instance) instance = openDb();
  return instance;
}

/** Runs `fn` inside a REAL SQLite transaction (BEGIN IMMEDIATE / COMMIT / ROLLBACK). */
function withTransaction(fn) {
  return getDb().transaction(fn)();
}

function closeDb() {
  if (instance) {
    instance.close();
    instance = null;
  }
}

module.exports = { openDb, getDb, withTransaction, closeDb };
