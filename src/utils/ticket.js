'use strict';

const crypto = require('node:crypto');

/** Generates a unique ticket number, re-checking the UNIQUE constraint. */
function generateTicket(db) {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const exists = db.prepare('SELECT 1 FROM parking_sessions WHERE ticket_number = ?');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
    const ticket = `PF-${date}-${suffix}`;
    if (!exists.get(ticket)) return ticket;
  }
  throw new Error('Could not generate a unique ticket number');
}

function generateReference(prefix) {
  return `${prefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto
    .randomBytes(5)
    .toString('hex')
    .toUpperCase()}`;
}

module.exports = { generateTicket, generateReference };
