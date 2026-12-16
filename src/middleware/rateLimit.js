'use strict';

const rateLimit = require('express-rate-limit');
const { AppError } = require('../utils/errors');

const limited = (message) => (req, res, next) =>
  next(new AppError(429, 'RATE_LIMITED', message));

/** Global limiter: 300 requests / 15 min per IP. */
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limited('Too many requests'),
});

/** Stricter limiter for login: 10 attempts / 15 min per IP. */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: limited('Too many login attempts'),
});

module.exports = { globalLimiter, authLimiter };
