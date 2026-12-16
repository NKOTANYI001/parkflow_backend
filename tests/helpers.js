'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * Boots an isolated, freshly migrated + seeded SQLite database and an Express
 * app for each test file. No .env or running server required.
 */
function createTestContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parkflow-test-'));
  const dbPath = path.join(dir, 'test.db');
  process.env.NODE_ENV = 'test';
  process.env.DB_PATH = dbPath;
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.CORS_ORIGIN = 'http://localhost:5173';

  jest.resetModules();
  const { closeDb } = require('../src/db');
  const { seed } = require('../src/db/seed');
  seed(); // opens, migrates, seeds, closes its own connection
  const { createApp } = require('../src/app');
  const request = require('supertest');
  const app = createApp();

  const login = async (email, password = 'Parkflow123!') => {
    const res = await request(app).post('/api/auth/login').send({ email, password });
    if (res.status !== 200) throw new Error(`Login failed for ${email}: ${JSON.stringify(res.body)}`);
    return res.body.data.token;
  };

  const cleanup = () => {
    closeDb();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may keep WAL handles briefly; temp dir is disposable */
    }
  };

  return { app, request, login, cleanup, dbPath };
}

module.exports = { createTestContext };
