'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDb } = require('../db');
const { unauthorized } = require('../utils/errors');
const { facilityIdsFor } = require('../services/auth.service');

/** Verifies the Bearer JWT and attaches a safe req.user (with facility scope). */
function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized('Missing Bearer token'));

  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret);
  } catch {
    return next(unauthorized('Invalid or expired token'));
  }

  const db = getDb();
  const user = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.status, r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
    )
    .get(payload.sub);
  if (!user || user.status !== 'ACTIVE') return next(unauthorized('Account is not active'));

  req.user = { ...user, facilityIds: facilityIdsFor(user, db) };
  return next();
}

module.exports = { authenticate };
