'use strict';

const { forbidden, badRequest } = require('../utils/errors');

const ROLE_PERMISSIONS = {
  OWNER: ['*'],
  MANAGER: [
    'facilities:read', 'slots:read', 'slots:update', 'sessions:read',
    'entry:create', 'checkout:quote', 'sessions:confirm',
    'payments:create', 'payments:void', 'payments:receipt',
    'dashboard:read', 'reports:read', 'audit:read', 'users:create',
  ],
  ATTENDANT: [
    'facilities:read', 'slots:read', 'sessions:read', 'entry:create', 'dashboard:read',
  ],
  CASHIER: [
    'facilities:read', 'slots:read', 'sessions:read', 'checkout:quote',
    'payments:create', 'payments:receipt', 'dashboard:read',
  ],
};

function can(role, permission) {
  const list = ROLE_PERMISSIONS[role] || [];
  return list.includes('*') || list.includes(permission);
}

/** 403 when the role lacks the permission. */
function permit(...permissions) {
  return (req, res, next) => {
    if (!req.user) return next(forbidden());
    if (permissions.every((permission) => can(req.user.role, permission))) return next();
    return next(forbidden(`Role ${req.user.role} cannot perform this action`));
  };
}

function canAccessFacility(user, facilityId) {
  if (!user) return false;
  if (user.role === 'OWNER') return true;
  return user.facilityIds.includes(Number(facilityId));
}

function assertFacility(user, facilityId) {
  if (!canAccessFacility(user, facilityId)) {
    throw forbidden('Facility is outside your assigned scope');
  }
  return Number(facilityId);
}

/** Resolves ?facilityId (or body), defaulting to the user's first facility. */
function resolveFacilityId(req) {
  const raw = req.valid?.query?.facilityId ?? req.valid?.body?.facilityId ?? null;
  if (raw === null || raw === undefined || raw === '') {
    if (req.user.role === 'OWNER') return null; // null = all facilities
    return req.user.facilityIds[0] ?? null;
  }
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('facilityId must be a positive integer');
  return assertFacility(req.user, id);
}

/** Comma-separated placeholders are never used for user input; ids are numbers. */
function facilityScopeClause(user, facilityId, column, params) {
  if (facilityId) {
    params.facilityId = facilityId;
    return `${column} = @facilityId`;
  }
  if (user.role === 'OWNER') return '1 = 1';
  if (!user.facilityIds.length) return '1 = 0';
  const keys = user.facilityIds.map((id, index) => {
    params[`scope${index}`] = id;
    return `@scope${index}`;
  });
  return `${column} IN (${keys.join(',')})`;
}

module.exports = { ROLE_PERMISSIONS, can, permit, canAccessFacility, assertFacility, resolveFacilityId, facilityScopeClause };
