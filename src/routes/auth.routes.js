'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');
const { loginHandler, meHandler } = require('../controllers/auth.controller');
const { authLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const loginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
});

router.post('/login', authLimiter, validate(loginSchema), loginHandler);
router.get('/me', authenticate, meHandler);

module.exports = router;
