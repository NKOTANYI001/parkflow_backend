'use strict';

const express = require('express');
const { ok } = require('../utils/response');
const { authenticate } = require('../middleware/auth');
const authRoutes = require('./auth.routes');
const userRoutes = require('./user.routes');

const router = express.Router();

// Public routes.
router.get('/health', (req, res) =>
  ok(res, { status: 'ok', service: 'parkflow-api', timestamp: new Date().toISOString() }),
);
router.use('/auth', authRoutes);

// Everything below requires a valid JWT.
router.use(authenticate);
router.use('/users', userRoutes);

module.exports = router;
