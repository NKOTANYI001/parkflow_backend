'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');

dotenv.config();

const env = process.env.NODE_ENV || 'development';
const isProduction = env === 'production';

// Production is configured from the environment only: no silent fallbacks.
if (isProduction) {
  const required = ['JWT_SECRET', 'DB_PATH', 'CORS_ORIGIN', 'PORT'];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
  }
  if (process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
}

const config = {
  env,
  isProduction,
  isTest: env === 'test',
  port: Number(process.env.PORT || 4000),
  jwt: {
    // Production requires an explicit secret; dev/test get a per-process random
    // secret so no secret value is ever present in the source tree or history.
    secret: process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
  },
  dbPath: path.resolve(
    process.cwd(),
    process.env.DB_PATH || path.join('data', 'parkflow.db'),
  ),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
};

Object.freeze(config.jwt);
module.exports = Object.freeze(config);
