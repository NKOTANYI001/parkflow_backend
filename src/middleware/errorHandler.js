'use strict';

const { AppError } = require('../utils/errors');
const config = require('../config');

/** Centralized error handler: { success: false, error: { code, message, details } }. */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({
      success: false,
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
  }

  if (err && (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === 'SQLITE_CONSTRAINT_CHECK')) {
    return res.status(409).json({
      success: false,
      error: { code: 'CONFLICT', message: 'A database constraint was violated' },
    });
  }

  // Never leak secrets, stack traces or SQL in responses/logs.
  if (!config.isTest) {
    console.error(`[${req.method} ${req.originalUrl}] ${err.name || 'Error'}: request failed`);
  }

  return res.status(500).json({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
  });
}

function notFoundHandler(req, res) {
  return res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.originalUrl} not found` },
  });
}

module.exports = { errorHandler, notFoundHandler };
