'use strict';

const { getDb } = require('../db');
const { conflict } = require('../utils/errors');
const { durationMinutes, roundMoney, nowIso } = require('../utils/time');

/** Facility-specific rule wins over the global (facility_id IS NULL) rule. */
function findRule(vehicleType, facilityId, db = getDb()) {
  return db
    .prepare(
      `SELECT * FROM pricing_rules
       WHERE vehicle_type = @vehicleType
         AND active = 1
         AND (facility_id IS NULL OR facility_id = @facilityId)
       ORDER BY (facility_id IS NULL) ASC, id DESC
       LIMIT 1`,
    )
    .get({ vehicleType, facilityId });
}

/**
 * Duration-based fee: the grace period is deducted first, then the rate is
 * prorated by the minute; the minimum charge applies whenever time is billable.
 */
function calculateQuote(session, at = nowIso(), db = getDb()) {
  const rule = findRule(session.vehicle_type, session.facility_id, db);
  if (!rule) throw conflict('No active pricing rule for this vehicle type');

  const minutes = durationMinutes(session.entry_time, at);
  const billableMinutes = Math.max(0, minutes - rule.grace_period_minutes);
  const prorated = (billableMinutes / 60) * rule.rate_per_hour;
  const fee = billableMinutes === 0 ? 0 : roundMoney(Math.max(rule.minimum_charge, prorated));

  return {
    sessionId: session.id,
    ticketNumber: session.ticket_number,
    facilityId: session.facility_id,
    slotId: session.slot_id,
    plate: session.plate,
    vehicleType: session.vehicle_type,
    entryTime: session.entry_time,
    quotedAt: at,
    durationMinutes: minutes,
    billableMinutes,
    gracePeriodMinutes: rule.grace_period_minutes,
    ratePerHour: rule.rate_per_hour,
    minimumCharge: rule.minimum_charge,
    fee,
    amount: fee,
  };
}

module.exports = { findRule, calculateQuote };
