'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { permit } = require('../middleware/rbac');
const {
  facilitiesHandler,
  slotsHandler,
  availabilityHandler,
} = require('../controllers/facility.controller');

const router = express.Router();

const facilityQuery = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
  status: z.enum(['AVAILABLE', 'OCCUPIED', 'RESERVED', 'OUT_OF_SERVICE']).optional(),
});

router.get('/facilities', permit('facilities:read'), facilitiesHandler);
router.get('/slots', permit('slots:read'), validate(facilityQuery, 'query'), slotsHandler);
router.get('/availability', permit('slots:read'), validate(facilityQuery, 'query'), availabilityHandler);

module.exports = router;
