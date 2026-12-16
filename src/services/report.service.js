'use strict';

const { getDb } = require('../db');
const { assertFacility, facilityScopeClause } = require('../middleware/rbac');
const { listAuditLogs } = require('./audit.service');

function startOfTodayIso() {
  return new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').toISOString();
}

function scopeFor(user, facilityId, column, params, db = getDb()) {
  if (facilityId) {
    params.facilityId = assertFacility(user, facilityId);
    return `${column} = @facilityId`;
  }
  return facilityScopeClause(user, null, column, params);
}

function dashboard(user, { facilityId } = {}, db = getDb()) {
  const params = { todayStart: startOfTodayIso() };
  const slotScope = scopeFor(user, facilityId, 'facility_id', params, db);
  const sessionScope = scopeFor(user, facilityId, 'facility_id', params, db);
  const paymentScope = scopeFor(user, facilityId, 'facility_id', params, db);

  const slotRows = db
    .prepare(`SELECT status, COUNT(*) AS n FROM slots WHERE ${slotScope} GROUP BY status`)
    .all(params);
  const slots = { AVAILABLE: 0, OCCUPIED: 0, RESERVED: 0, OUT_OF_SERVICE: 0 };
  slotRows.forEach((row) => {
    slots[row.status] = row.n;
  });
  const totalSlots = Object.values(slots).reduce((sum, n) => sum + n, 0);

  const activeSessions = db
    .prepare(
      `SELECT COUNT(*) AS n FROM parking_sessions
       WHERE status = 'ACTIVE' AND ${sessionScope}`,
    )
    .get(params).n;
  const vehiclesToday = db
    .prepare(
      `SELECT COUNT(DISTINCT vehicle_id) AS n FROM parking_sessions
       WHERE entry_time >= @todayStart AND ${sessionScope}`,
    )
    .get(params).n;
  const revenueToday = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM payments
       WHERE status = 'SUCCESS' AND created_at >= @todayStart AND ${paymentScope}`,
    )
    .get(params).total;
  const paymentSummary = db
    .prepare(
      `SELECT method, status, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
       FROM payments WHERE ${paymentScope} GROUP BY method, status ORDER BY method, status`,
    )
    .all(params);
  const revenueAllTime = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM payments
       WHERE status = 'SUCCESS' AND ${paymentScope}`,
    )
    .get(params).total;

  return {
    generatedAt: new Date().toISOString(),
    totalSlots,
    available: slots.AVAILABLE,
    occupied: slots.OCCUPIED,
    reserved: slots.RESERVED,
    outOfService: slots.OUT_OF_SERVICE,
    occupancyRate: totalSlots ? Math.round((slots.OCCUPIED / totalSlots) * 100) : 0,
    activeSessions,
    vehiclesRegisteredToday: vehiclesToday,
    revenueToday,
    revenueAllTime,
    paymentSummary,
  };
}

/** Date-range and facility filtered report, always parameterized. */
function reports(user, { from, to, facilityId } = {}, db = getDb()) {
  const params = {};
  const sessionScope = scopeFor(user, facilityId, 'ps.facility_id', params, db);
  const paymentScope = scopeFor(user, facilityId, 'p.facility_id', params, db);
  const fromDate = from || '1970-01-01T00:00:00.000Z';
  const toDate = to || new Date().toISOString();
  params.from = fromDate;
  params.to = toDate;

  const overview = db
    .prepare(
      `SELECT COUNT(*) AS sessions,
              SUM(CASE WHEN ps.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN ps.status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
              COALESCE(AVG(ps.duration_minutes), 0) AS avgDurationMinutes
       FROM parking_sessions ps
       WHERE ps.entry_time >= @from AND ps.entry_time <= @to AND ${sessionScope}`,
    )
    .get(params);
  const revenue = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count FROM payments p
       WHERE p.status = 'SUCCESS' AND p.created_at >= @from
         AND p.created_at <= @to AND ${paymentScope}`,
    )
    .get(params);
  const paymentBreakdown = db
    .prepare(
      `SELECT method, status, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
       FROM payments p
       WHERE p.created_at >= @from AND p.created_at <= @to AND ${paymentScope}
       GROUP BY method, status ORDER BY method, status`,
    )
    .all(params);
  const byVehicleType = db
    .prepare(
      `SELECT ps.vehicle_type, COUNT(*) AS sessions,
              COALESCE(SUM(ps.fee_amount), 0) AS fees
       FROM parking_sessions ps
       WHERE ps.entry_time >= @from AND ps.entry_time <= @to AND ${sessionScope}
       GROUP BY ps.vehicle_type ORDER BY ps.vehicle_type`,
    )
    .all(params);
  const daily = db
    .prepare(
      `SELECT substr(p.created_at, 1, 10) AS day, COALESCE(SUM(p.amount), 0) AS revenue,
              COUNT(*) AS payments
       FROM payments p
       WHERE p.status = 'SUCCESS' AND p.created_at >= @from
         AND p.created_at <= @to AND ${paymentScope}
       GROUP BY substr(p.created_at, 1, 10) ORDER BY day`,
    )
    .all(params);

  return {
    filters: { from: fromDate, to: toDate, facilityId: facilityId || null },
    overview: {
      sessions: overview.sessions,
      completed: overview.completed || 0,
      active: overview.active || 0,
      averageDurationMinutes: Math.round(overview.avgDurationMinutes || 0),
    },
    revenue: { total: revenue.total, successfulPayments: revenue.count },
    paymentBreakdown,
    byVehicleType,
    daily,
  };
}

function auditLogs(user, { from, to, action, limit } = {}, db = getDb()) {
  const facilityIds = user.role === 'OWNER' ? null : user.facilityIds;
  return listAuditLogs({ from, to, action, facilityIds, limit: limit || 100 }, db);
}

module.exports = { dashboard, reports, auditLogs, startOfTodayIso };
