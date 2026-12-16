'use strict';

const { getDb, withTransaction } = require('../db');
const { badRequest, conflict, notFound } = require('../utils/errors');
const { assertFacility, facilityScopeClause } = require('../middleware/rbac');
const { logAudit } = require('./audit.service');
const { calculateQuote } = require('./pricing.service');
const { findActiveSession } = require('./parking.service');
const { generateReference } = require('../utils/ticket');
const { nowIso, durationMinutes } = require('../utils/time');

function paymentRow(id, db = getDb()) {
  return db
    .prepare(
      `SELECT p.*, u.name AS created_by_name, f.name AS facility_name
       FROM payments p
       JOIN users u ON u.id = p.created_by
       JOIN facilities f ON f.id = p.facility_id
       WHERE p.id = ?`,
    )
    .get(id);
}

function publicPayment(payment) {
  return {
    id: payment.id,
    sessionId: payment.session_id,
    facilityId: payment.facility_id,
    amount: payment.amount,
    method: payment.method,
    reference: payment.reference,
    status: payment.status,
    simulatedResult: payment.simulated_result,
    voidReason: payment.void_reason,
    createdBy: payment.created_by,
    createdByName: payment.created_by_name ?? undefined,
    createdAt: payment.created_at,
    updatedAt: payment.updated_at,
  };
}

function buildReceipt(payment, session, db = getDb()) {
  const slot = db.prepare('SELECT id, code FROM slots WHERE id = ?').get(session.slot_id);
  return {
    receiptNumber: `RCP-${String(payment.id).padStart(6, '0')}`,
    paymentId: payment.id,
    reference: payment.reference,
    method: payment.method,
    status: payment.status,
    amount: payment.amount,
    paidAt: payment.created_at,
    cashier: { id: payment.created_by, name: payment.created_by_name },
    facility: { id: payment.facility_id, name: payment.facility_name },
    session: {
      id: session.id,
      ticketNumber: session.ticket_number,
      plate: session.plate,
      vehicleType: session.vehicle_type,
      entryTime: session.entry_time,
      exitTime: session.exit_time,
      durationMinutes: session.duration_minutes,
      feeAmount: session.fee_amount,
      status: session.status,
    },
    slot: { id: slot?.id, code: slot?.code },
  };
}

/**
 * Payment creation and (only on SUCCESS) session completion + slot release happen
 * inside one SQLite transaction. MOBILE_MONEY is fully simulated.
 */
function createPayment(payload, user) {
  const db = getDb();
  const session = findActiveSession(payload.sessionId, db);
  if (!session) throw notFound('Session not found');
  assertFacility(user, session.facility_id);
  if (session.status !== 'ACTIVE') throw conflict('Session is already completed');

  const at = nowIso();
  const quote = calculateQuote(session, at, db);
  if (Math.abs(payload.amount - quote.fee) > 0.01) {
    throw badRequest(`Amount ${payload.amount.toFixed(2)} does not match the calculated fee ${quote.fee.toFixed(2)}`);
  }

  const method = payload.method;
  const failed = method === 'MOBILE_MONEY' && payload.simulateFailure === true;
  const pending = method === 'MOBILE_MONEY' && payload.simulatePending === true;
  const status = failed ? 'FAILED' : pending ? 'PENDING' : 'SUCCESS';
  const simulatedResult = method === 'MOBILE_MONEY'
    ? (failed ? 'SIMULATED_FAILURE' : pending ? 'SIMULATED_PENDING' : 'SIMULATED_SUCCESS')
    : null;
  const reference = generateReference(method === 'CASH' ? 'CASH' : 'SIM');

  return withTransaction(() => {
    const existing = db
      .prepare("SELECT id FROM payments WHERE session_id = ? AND status = 'SUCCESS'")
      .get(session.id);
    if (existing) throw conflict('Session already has a successful payment');
    // Re-assert state inside the transaction (guards against concurrent requests).
    const current = db
      .prepare("SELECT * FROM parking_sessions WHERE id = ? AND status = 'ACTIVE'")
      .get(session.id);
    if (!current) throw conflict('Session is no longer active');

    const result = db
      .prepare(
        `INSERT INTO payments
           (session_id, facility_id, amount, method, reference, status, simulated_result, created_by)
         VALUES (@sessionId, @facilityId, @amount, @method, @reference, @status, @simulatedResult, @createdBy)`,
      )
      .run({
        sessionId: session.id,
        facilityId: session.facility_id,
        amount: quote.fee,
        method,
        reference,
        status,
        simulatedResult,
        createdBy: user.id,
      });
    const paymentId = Number(result.lastInsertRowid);

    logAudit(
      {
        userId: user.id,
        action: 'PAYMENT_CREATE',
        entityType: 'payments',
        entityId: paymentId,
        facilityId: session.facility_id,
        details: { reference, amount: quote.fee, method, status, ticket: session.ticket_number },
      },
      db,
    );

    let completedSession = null;
    let releasedSlot = null;
    let receipt = null;

    if (status === 'SUCCESS') {
      const minutes = durationMinutes(session.entry_time, at);
      db.prepare(
        `UPDATE parking_sessions
         SET status = 'COMPLETED', exit_time = @at, duration_minutes = @minutes,
             fee_amount = @fee, completed_by = @userId
         WHERE id = @id AND status = 'ACTIVE'`,
      ).run({ at, minutes, fee: quote.fee, userId: user.id, id: session.id });
      db.prepare("UPDATE slots SET status = 'AVAILABLE' WHERE id = ?").run(session.slot_id);

      logAudit(
        {
          userId: user.id,
          action: 'CHECKOUT',
          entityType: 'parking_sessions',
          entityId: session.id,
          facilityId: session.facility_id,
          details: { ticket: session.ticket_number, fee: quote.fee, durationMinutes: minutes, paymentId },
        },
        db,
      );

      completedSession = db.prepare('SELECT * FROM parking_sessions WHERE id = ?').get(session.id);
      releasedSlot = db.prepare('SELECT id, code, status FROM slots WHERE id = ?').get(session.slot_id);
      const payment = paymentRow(paymentId, db);
      receipt = buildReceipt(payment, completedSession, db);
    }

    return {
      payment: publicPayment(paymentRow(paymentId, db)),
      session: completedSession
        ? { id: completedSession.id, status: completedSession.status, feeAmount: completedSession.fee_amount }
        : { id: session.id, status: 'ACTIVE', feeAmount: null },
      slot: releasedSlot,
      quote,
      receipt,
    };
  });
}

/**
 * Settles a simulated MOBILE_MONEY payment created with simulatePending.
 * A SUCCESS confirmation updates the payment, completes the session, releases
 * the slot and writes the audit rows in ONE transaction; a FAILED confirmation
 * leaves the session and slot untouched (the slot is freed only after SUCCESS).
 */
function confirmPayment(paymentId, user, { simulateFailure = false } = {}) {
  const db = getDb();
  const payment = paymentRow(paymentId, db);
  if (!payment) throw notFound('Payment not found');
  assertFacility(user, payment.facility_id);
  if (payment.status !== 'PENDING') throw conflict('Only pending payments can be confirmed');

  return withTransaction(() => {
    const current = paymentRow(paymentId, db);
    if (!current || current.status !== 'PENDING') throw conflict('Payment is no longer pending');
    const session = findActiveSession(current.session_id, db);
    if (!session || session.status !== 'ACTIVE') throw conflict('Session is no longer active');
    if (db.prepare("SELECT id FROM payments WHERE session_id = ? AND status = 'SUCCESS'").get(session.id)) {
      throw conflict('Session already has a successful payment');
    }

    const failed = simulateFailure === true;
    const status = failed ? 'FAILED' : 'SUCCESS';
    const at = nowIso();
    const simulatedResult = current.method === 'MOBILE_MONEY'
      ? (failed ? 'SIMULATED_FAILURE' : 'SIMULATED_SUCCESS')
      : current.simulated_result;
    const updated = db
      .prepare(
        `UPDATE payments SET status = @status, simulated_result = @simulatedResult, updated_at = @at
         WHERE id = @id AND status = 'PENDING'`,
      )
      .run({ status, simulatedResult, at, id: current.id });
    if (updated.changes !== 1) throw conflict('Payment was settled by another request');

    logAudit(
      {
        userId: user.id,
        action: 'PAYMENT_CREATE',
        entityType: 'payments',
        entityId: current.id,
        facilityId: current.facility_id,
        details: {
          reference: current.reference,
          amount: current.amount,
          method: current.method,
          status,
          confirmedFrom: 'PENDING',
        },
      },
      db,
    );

    let completedSession = null;
    let releasedSlot = null;
    let receipt = null;
    if (status === 'SUCCESS') {
      const minutes = durationMinutes(session.entry_time, at);
      db.prepare(
        `UPDATE parking_sessions
         SET status = 'COMPLETED', exit_time = @at, duration_minutes = @minutes,
             fee_amount = @fee, completed_by = @userId
         WHERE id = @id AND status = 'ACTIVE'`,
      ).run({ at, minutes, fee: current.amount, userId: user.id, id: session.id });
      db.prepare("UPDATE slots SET status = 'AVAILABLE' WHERE id = ?").run(session.slot_id);
      logAudit(
        {
          userId: user.id,
          action: 'CHECKOUT',
          entityType: 'parking_sessions',
          entityId: session.id,
          facilityId: session.facility_id,
          details: {
            ticket: session.ticket_number,
            fee: current.amount,
            durationMinutes: minutes,
            paymentId: current.id,
          },
        },
        db,
      );
      completedSession = db.prepare('SELECT * FROM parking_sessions WHERE id = ?').get(session.id);
      releasedSlot = db.prepare('SELECT id, code, status FROM slots WHERE id = ?').get(session.slot_id);
      receipt = buildReceipt(paymentRow(current.id, db), completedSession, db);
    }

    return {
      payment: publicPayment(paymentRow(current.id, db)),
      session: completedSession
        ? { id: completedSession.id, status: completedSession.status, feeAmount: completedSession.fee_amount }
        : { id: session.id, status: 'ACTIVE', feeAmount: null },
      slot: releasedSlot,
      receipt,
    };
  });
}

function getReceipt(paymentId, user, db = getDb()) {
  const payment = paymentRow(paymentId, db);
  if (!payment) throw notFound('Payment not found');
  assertFacility(user, payment.facility_id);
  if (payment.status !== 'SUCCESS') throw conflict('Receipt is only available for successful payments');
  const session = db.prepare('SELECT * FROM parking_sessions WHERE id = ?').get(payment.session_id);
  return buildReceipt(payment, session, db);
}

/** Manager/Owner accounting correction; does not reopen a completed session. */
function voidPayment(paymentId, reason, user) {
  const db = getDb();
  return withTransaction(() => {
    const payment = paymentRow(paymentId, db);
    if (!payment) throw notFound('Payment not found');
    assertFacility(user, payment.facility_id);
    if (payment.status === 'VOIDED') throw conflict('Payment is already voided');
    db.prepare(
      `UPDATE payments SET status = 'VOIDED', void_reason = @reason,
                           voided_by = @userId, updated_at = @at
       WHERE id = @id`,
    ).run({ reason, userId: user.id, at: nowIso(), id: payment.id });
    logAudit(
      {
        userId: user.id,
        action: 'PAYMENT_VOID',
        entityType: 'payments',
        entityId: payment.id,
        facilityId: payment.facility_id,
        details: { reference: payment.reference, reason },
      },
      db,
    );
    return publicPayment(paymentRow(payment.id, db));
  });
}

function listPayments(user, { facilityId, status } = {}, db = getDb()) {
  const params = {};
  const scope = facilityId
    ? (() => {
        params.facilityId = assertFacility(user, facilityId);
        return 'p.facility_id = @facilityId';
      })()
    : facilityScopeClause(user, null, 'p.facility_id', params);
  const statusClause = status ? 'AND p.status = @status' : '';
  if (status) params.status = status;
  return db
    .prepare(
      `SELECT p.*, u.name AS created_by_name FROM payments p
       JOIN users u ON u.id = p.created_by
       WHERE ${scope} ${statusClause} ORDER BY p.created_at DESC, p.id DESC`,
    )
    .all(params)
    .map(publicPayment);
}

module.exports = { createPayment, confirmPayment, getReceipt, voidPayment, listPayments, publicPayment };
