'use strict';

const { getDb } = require('../db');

/** Writes an audit row. Call inside the surrounding transaction where relevant. */
function logAudit(entry, db = getDb()) {
  const {
    userId = null,
    action,
    entityType,
    entityId = null,
    facilityId = null,
    details = {},
  } = entry;
  return db
    .prepare(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, facility_id, details)
       VALUES (@userId, @action, @entityType, @entityId, @facilityId, @details)`,
    )
    .run({
      userId,
      action,
      entityType,
      entityId,
      facilityId,
      // Never persist secrets: details are an explicit, curated JSON object.
      details: JSON.stringify(details),
    });
}

function listAuditLogs({ from, to, action, facilityIds, limit = 100 }, db = getDb()) {
  const clauses = [];
  const params = {};
  if (from) {
    clauses.push('a.created_at >= @from');
    params.from = from;
  }
  if (to) {
    clauses.push('a.created_at <= @to');
    params.to = to;
  }
  if (action) {
    clauses.push('a.action = @action');
    params.action = action;
  }
  if (facilityIds) {
    if (!facilityIds.length) return [];
    const keys = facilityIds.map((id, index) => {
      params[`f${index}`] = id;
      return `@f${index}`;
    });
    clauses.push(`(a.facility_id IN (${keys.join(',')}) OR a.facility_id IS NULL)`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.facility_id, a.details,
              a.created_at, a.user_id, u.name AS user_name, r.name AS user_role
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN roles r ON r.id = u.role_id
       ${where}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT @limit`,
    )
    .all({ ...params, limit });
}

module.exports = { logAudit, listAuditLogs };
