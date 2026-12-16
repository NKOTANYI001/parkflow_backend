'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { permit } = require('../middleware/rbac');
const {
  entryHandler,
  sessionsHandler,
  quoteHandler,
  checkoutHandler,
  confirmHandler,
} = require('../controllers/parking.controller');

const router = express.Router();

const entrySchema = z.object({
  plate: z.string().trim().min(3).max(16).regex(/^[A-Za-z0-9][A-Za-z0-9 -]*[A-Za-z0-9]$/),
  vehicleType: z.enum(['CAR', 'BIKE', 'VAN']),
  phone: z.string().trim().max(30).optional(),
  photoUrl: z.string().trim().max(500).optional(),
  slotId: z.number().int().positive().optional(),
  facilityId: z.number().int().positive().optional(),
});

const sessionsQuery = z.object({
  search: z.string().trim().max(60).optional(),
  facilityId: z.coerce.number().int().positive().optional(),
  status: z.enum(['ACTIVE', 'ALL']).optional(),
});

const sessionIdParam = z.object({
  sessionId: z.coerce.number().int().positive(),
});

const checkoutSchema = z.object({
  sessionId: z.number().int().positive(),
  facilityId: z.number().int().positive().optional(),
});

router.post('/entry', permit('entry:create'), validate(entrySchema), entryHandler);
router.get('/sessions', permit('sessions:read'), validate(sessionsQuery, 'query'), sessionsHandler);
router.get(
  '/sessions/:sessionId/quote',
  permit('checkout:quote'),
  validate(sessionIdParam, 'params'),
  quoteHandler,
);
router.post('/checkout', permit('checkout:quote'), validate(checkoutSchema), checkoutHandler);
router.post(
  '/confirm',
  permit('sessions:confirm'),
  validate(
    z.object({
      sessionId: z.number().int().positive(),
      reason: z.string().trim().min(3).max(200),
    }),
  ),
  confirmHandler,
);

module.exports = router;
