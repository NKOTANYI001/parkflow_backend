'use strict';

const { getDb, withTransaction } = require('../db');
const { badRequest, conflict, forbidden, notFound } = require('../utils/errors');
const { assertFacility, facilityScopeClause } = require('../middleware/rbac');
const { logAudit } = require('./audit.service');
const { calculateQuote } = require('./pricing.service');
const { generateTicket } = require('../utils/ticket');
const { nowIso, durationMinutes } = require('../utils/time');

function normalizePlate(value) {
  return String(value).trim().toUpperCase().replace(/\s+/g, ' ');
}

function defaultFacilityId(user, db = getDb()) {
  if (user.facilityIds.length) return user.facilityIds[0];
  if (user.role === 'OWNER') return db.prepare('SELECT id FROM facilities ORDER BY id LIMIT 1').get()?.id;
  return null;
}

function listFacilities(user, db = getDb()) {
  const params = {};
  const scope = facilityScopeClause(user, null, 'f.id', params);
  return db
    .prepare(
      `SELECT f.id, f.code, f.name, f.address, f.floors,
              (SELECT COUNT(*) FROM slots s WHERE s.facility_id = f.id) AS slot_count
       FROM facilities f WHERE ${scope} ORDER BY f.id`,
    )
    .all(params);
}

function listSlots(user, { facilityId, status } = {}, db = getDb()) {
  const resolved = facilityId ? assertFacility(user, facilityId) : defaultFacilityId(user, db);
  if (!resolved) return { slots: [], counts: { AVAILABLE: 0, OCCUPIED: 0, RESERVED: 0, OUT_OF_SERVICE: 0 } };
  const params = { facilityId: resolved };
  const statusClause = status ? 'AND s.status = @status' : '';
  if (status) params.status = status;
  const slots = db
    .prepare(
      `SELECT s.id, s.code, s.zone, s.slot_type, s.floor_label, s.status,
              s.accepted_types, s.facility_id,
              ps.plate AS current_plate, ps.ticket_number AS current_ticket
       FROM slots s
       LEFT JOIN parking_sessions ps
         ON ps.slot_id = s.id AND ps.status = 'ACTIVE'
       WHERE s.facility_id = @facilityId ${statusClause}
       ORDER BY s.zone, s.code`,
    )
    .all(params);
  const counts = { AVAILABLE: 0, OCCUPIED: 0, RESERVED: 0, OUT_OF_SERVICE: 0 };
  for (const row of db
    .prepare('SELECT status, COUNT(*) AS n FROM slots WHERE facility_id = ? GROUP BY status')
    .all(resolved)) {
    counts[row.status] = row.n;
  }
  return { slots, counts, facilityId: resolved };
}

function availability(user, facilityId, db = getDb()) {
  const { counts, facilityId: id } = listSlots(user, { facilityId }, db);
  const facility = db.prepare('SELECT id, code, name FROM facilities WHERE id = ?').get(id);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return {
    facility,
    total,
    available: counts.AVAILABLE,
    occupied: counts.OCCUPIED,
    reserved: counts.RESERVED,
    outOfService: counts.OUT_OF_SERVICE,
    occupancyRate: total ? Math.round((counts.OCCUPIED / total) * 100) : 0,
    counts,
  };
}

function findActiveSession(id, db = getDb()) {
  return db
    .prepare(
      `SELECT ps.*, sl.code AS slot_code, f.name AS facility_name
       FROM parking_sessions ps
       JOIN slots sl ON sl.id = ps.slot_id
       JOIN facilities f ON f.id = ps.facility_id
       WHERE ps.id = ?`,
    )
    .get(id);
}

/**
 * Vehicle entry runs in ONE transaction:
 * create vehicle (if needed) + create ACTIVE session + mark slot OCCUPIED + audit.
 * Any failure rolls back all of them.
 */
function registerEntry(payload, user) {
  const db = getDb();
  const facilityId = payload.facilityId
    ? assertFacility(user, payload.facilityId)
    : defaultFacilityId(user, db);
  if (!facilityId) throw forbidden('No facility assigned to this account');

  const plate = normalizePlate(payload.plate);
  const vehicleType = payload.vehicleType;
  const phone = payload.phone || null;
  const photoUrl = payload.photoUrl || null;
  const entryTime = nowIso(); // server-side entry time, never trusted from the client

  return withTransaction(() => {
    if (db.prepare("SELECT id FROM parking_sessions WHERE plate = @plate AND status = 'ACTIVE'").get({ plate })) {
      throw conflict('Plate already has an active session');
    }

    let slot;
    if (payload.slotId) {
      slot = db
        .prepare('SELECT * FROM slots WHERE id = @slotId AND facility_id = @facilityId')
        .get({ slotId: payload.slotId, facilityId });
      if (!slot) throw notFound('Slot not found in this facility');
    } else {
      slot = db
        .prepare(
          `SELECT * FROM slots
           WHERE facility_id = @facilityId AND status = 'AVAILABLE'
           ORDER BY id LIMIT 1`,
        )
        .get({ facilityId });
      // Auto-suggestion must respect the vehicle type.
      if (slot && !slot.accepted_types.split(',').includes(vehicleType)) {
        slot = db
          .prepare(
            `SELECT * FROM slots
             WHERE facility_id = @facilityId AND status = 'AVAILABLE'
               AND (',' || accepted_types || ',') LIKE '%,' || @vehicleType || ',%'
             ORDER BY id LIMIT 1`,
          )
          .get({ facilityId, vehicleType });
      }
    }
    if (!slot) throw conflict('No available slot for this vehicle type');
    if (slot.status === 'OUT_OF_SERVICE') throw conflict('Slot is out of service');
    if (slot.status !== 'AVAILABLE') throw conflict('Slot is already occupied or reserved');
    if (!slot.accepted_types.split(',').includes(vehicleType)) {
      throw badRequest(`Slot ${slot.code} does not accept ${vehicleType} vehicles`);
    }
    if (db.prepare("SELECT id FROM parking_sessions WHERE slot_id = ? AND status = 'ACTIVE'").get(slot.id)) {
      throw conflict('Slot is already in use');
    }

    let vehicle = db.prepare('SELECT * FROM vehicles WHERE plate = ?').get(plate);
    if (vehicle && vehicle.vehicle_type !== vehicleType) {
      throw conflict('Plate is registered with a different vehicle type');
    }
    if (!vehicle) {
      const result = db
        .prepare(
          `INSERT INTO vehicles (plate, vehicle_type, phone, photo_url)
           VALUES (@plate, @vehicleType, @phone, @photoUrl)`,
        )
        .run({ plate, vehicleType, phone, photoUrl });
      vehicle = { id: Number(result.lastInsertRowid) };
    } else if (phone || photoUrl) {
      db.prepare(
        `UPDATE vehicles SET phone = COALESCE(@phone, phone),
                              photo_url = COALESCE(@photoUrl, photo_url)
         WHERE id = @id`,
      ).run({ phone, photoUrl, id: vehicle.id });
    }

    const ticketNumber = generateTicket(db);
    const insert = db
      .prepare(
        `INSERT INTO parking_sessions
           (ticket_number, vehicle_id, slot_id, facility_id, plate, vehicle_type,
            phone, photo_url, entry_time, status, created_by)
         VALUES (@ticketNumber, @vehicleId, @slotId, @facilityId, @plate, @vehicleType,
                 @phone, @photoUrl, @entryTime, 'ACTIVE', @createdBy)`,
      )
      .run({
        ticketNumber,
        vehicleId: vehicle.id,
        slotId: slot.id,
        facilityId,
        plate,
        vehicleType,
        phone,
        photoUrl,
        entryTime,
        createdBy: user.id,
      });
    const sessionId = Number(insert.lastInsertRowid);

    const updated = db
      .prepare("UPDATE slots SET status = 'OCCUPIED' WHERE id = @id AND status = 'AVAILABLE'")
      .run({ id: slot.id });
    if (updated.changes !== 1) throw conflict('Slot was taken by another request');

    logAudit(
      {
        userId: user.id,
        action: 'ENTRY',
        entityType: 'parking_sessions',
        entityId: sessionId,
        facilityId,
        details: { ticket: ticketNumber, plate, slot: slot.code, vehicleType },
      },
      db,
    );

    return {
      session: {
        id: sessionId,
        ticketNumber,
        plate,
        vehicleType,
        phone,
        photoUrl,
        slotId: slot.id,
        slotCode: slot.code,
        facilityId,
        entryTime,
        status: 'ACTIVE',
      },
      ticket: ticketNumber,
    };
  });
}

function listSessions(user, { search, facilityId, status = 'ACTIVE' } = {}, db = getDb()) {
  const params = {};
  const scope = facilityId
    ? (() => {
        params.facilityId = assertFacility(user, facilityId);
        return 'ps.facility_id = @facilityId';
      })()
    : facilityScopeClause(user, null, 'ps.facility_id', params);
  const searchClause = search
    ? `AND (ps.plate LIKE @query OR ps.ticket_number LIKE @query OR sl.code LIKE @query)`
    : '';
  if (search) params.query = `%${String(search).trim().toUpperCase()}%`;
  const statusClause = status === 'ALL' ? "ps.status IN ('ACTIVE','COMPLETED')" : "ps.status = 'ACTIVE'";
  const rows = db
    .prepare(
      `SELECT ps.id, ps.ticket_number, ps.plate, ps.vehicle_type, ps.phone, ps.photo_url,
              ps.entry_time, ps.exit_time, ps.duration_minutes, ps.fee_amount,
              ps.status, ps.facility_id, ps.slot_id,
              sl.code AS slot_code, f.name AS facility_name
       FROM parking_sessions ps
       JOIN slots sl ON sl.id = ps.slot_id
       JOIN facilities f ON f.id = ps.facility_id
       WHERE ${statusClause} AND ${scope} ${searchClause}
       ORDER BY ps.entry_time DESC, ps.id DESC`,
    )
    .all(params);
  return {
    sessions: rows.map((row) => ({
      ...row,
      durationMinutes:
        row.status === 'ACTIVE' ? durationMinutes(row.entry_time) : row.duration_minutes,
      estimatedFee:
        row.status === 'ACTIVE' ? calculateQuote(row).fee : row.fee_amount,
    })),
  };
}

/** Checkout quote only: no state mutation; releasing the slot happens on payment. */
function checkoutQuote(sessionId, user, db = getDb()) {
  const session = findActiveSession(sessionId, db);
  if (!session) throw notFound('Session not found');
  assertFacility(user, session.facility_id);
  if (session.status !== 'ACTIVE') throw conflict('Session is not active');
  const quote = calculateQuote(session, nowIso(), db);
  logAudit(
    {
      userId: user.id,
      action: 'CHECKOUT',
      entityType: 'parking_sessions',
      entityId: session.id,
      facilityId: session.facility_id,
      details: { ticket: session.ticket_number, fee: quote.fee, durationMinutes: quote.durationMinutes },
    },
    db,
  );
  return quote;
}

/** Authorized manager confirmation: completes a session without a payment. */
function confirmCheckout(sessionId, reason, user) {
  const db = getDb();
  const session = findActiveSession(sessionId, db);
  if (!session) throw notFound('Session not found');
  assertFacility(user, session.facility_id);
  if (session.status !== 'ACTIVE') throw conflict('Session is not active');

  return withTransaction(() => {
    const current = db
      .prepare("SELECT * FROM parking_sessions WHERE id = ? AND status = 'ACTIVE'")
      .get(sessionId);
    if (!current) throw conflict('Session is no longer active');
    const at = nowIso();
    const quote = calculateQuote(current, at, db);
    const minutes = durationMinutes(current.entry_time, at);
    db.prepare(
      `UPDATE parking_sessions
       SET status = 'COMPLETED', exit_time = @at, duration_minutes = @minutes,
           fee_amount = @fee, completed_by = @userId
       WHERE id = @id`,
    ).run({ at, minutes, fee: quote.fee, userId: user.id, id: sessionId });
    db.prepare("UPDATE slots SET status = 'AVAILABLE' WHERE id = ?").run(current.slot_id);
    logAudit(
      {
        userId: user.id,
        action: 'CHECKOUT_CONFIRM',
        entityType: 'parking_sessions',
        entityId: sessionId,
        facilityId: current.facility_id,
        details: { ticket: current.ticket_number, fee: quote.fee, reason },
      },
      db,
    );
    return {
      session: {
        id: sessionId,
        status: 'COMPLETED',
        feeAmount: quote.fee,
        durationMinutes: minutes,
        exitTime: at,
      },
      slot: { id: current.slot_id, status: 'AVAILABLE' },
      quote,
    };
  });
}

module.exports = {
  normalizePlate,
  listFacilities,
  listSlots,
  availability,
  registerEntry,
  listActiveSessions: listSessions,
  listSessions,
  checkoutQuote,
  confirmCheckout,
  findActiveSession,
};
