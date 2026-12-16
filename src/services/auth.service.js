'use strict';

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDb, withTransaction } = require('../db');
const { unauthorized, conflict, badRequest, forbidden } = require('../utils/errors');
const { logAudit } = require('./audit.service');

const BCRYPT_COST = 10;

/** OWNER sees every facility; everyone else only their assignments. */
function facilityIdsFor(user, db = getDb()) {
  if (user.role === 'OWNER') {
    return db.prepare('SELECT id FROM facilities ORDER BY id').all().map((row) => row.id);
  }
  return db
    .prepare('SELECT facility_id FROM user_facilities WHERE user_id = ? ORDER BY facility_id')
    .all(user.id)
    .map((row) => row.facility_id);
}

function safeUser(user, db = getDb()) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    facilityIds: facilityIdsFor(user, db),
  };
}

function findUserByEmail(email, db = getDb()) {
  return db
    .prepare(
      `SELECT u.id, u.name, u.email, u.password_hash, u.status, r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.email = ?`,
    )
    .get(String(email).trim().toLowerCase());
}

function login({ email, password }) {
  const db = getDb();
  const user = findUserByEmail(email, db);
  if (!user || user.status !== 'ACTIVE' || !bcrypt.compareSync(password, user.password_hash)) {
    logAudit(
      { action: 'LOGIN_FAILED', entityType: 'users', details: { email: String(email).toLowerCase() } },
      db,
    );
    throw unauthorized('Incorrect email or password');
  }
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn,
  });
  logAudit({ userId: user.id, action: 'LOGIN', entityType: 'users', entityId: user.id }, db);
  return {
    token,
    expiresIn: config.jwt.expiresIn,
    user: safeUser(user, db),
  };
}

/** Owner/manager-only user creation; managers cannot create OWNER accounts. */
function createUser(payload, actor) {
  const db = getDb();
  const roleRow = db.prepare('SELECT id, name FROM roles WHERE name = ?').get(payload.role);
  if (!roleRow) throw badRequest('Unknown role');
  if (actor.role === 'MANAGER' && roleRow.name === 'OWNER') {
    throw forbidden('Managers cannot create owner accounts');
  }
  if (findUserByEmail(payload.email, db)) throw conflict('Email is already registered');

  const requestedFacilities = payload.facilityIds.length
    ? payload.facilityIds
    : actor.facilityIds;
  const allowed = new Set(actor.facilityIds);
  if (requestedFacilities.some((id) => !allowed.has(id))) {
    throw forbidden('Cannot assign a facility outside your scope');
  }
  const validFacilities = db.prepare('SELECT id FROM facilities WHERE id = ?');

  return withTransaction(() => {
    const result = db
      .prepare(
        `INSERT INTO users (role_id, name, email, password_hash, status)
         VALUES (@roleId, @name, @email, @passwordHash, 'ACTIVE')`,
      )
      .run({
        roleId: roleRow.id,
        name: payload.name,
        email: payload.email.trim().toLowerCase(),
        passwordHash: bcrypt.hashSync(payload.password, BCRYPT_COST),
      });
    const userId = Number(result.lastInsertRowid);
    const assign = db.prepare(
      'INSERT OR IGNORE INTO user_facilities (user_id, facility_id) VALUES (?, ?)',
    );
    for (const facilityId of requestedFacilities) {
      if (!validFacilities.get(facilityId)) throw badRequest(`Unknown facility ${facilityId}`);
      assign.run(userId, facilityId);
    }
    logAudit(
      {
        userId: actor.id,
        action: 'USER_CREATE',
        entityType: 'users',
        entityId: userId,
        details: { role: roleRow.name, facilityIds: requestedFacilities },
      },
      db,
    );
    return safeUser(
      {
        id: userId,
        name: payload.name,
        email: payload.email.trim().toLowerCase(),
        role: roleRow.name,
        status: 'ACTIVE',
      },
      db,
    );
  });
}

module.exports = { login, createUser, safeUser, facilityIdsFor, findUserByEmail };
