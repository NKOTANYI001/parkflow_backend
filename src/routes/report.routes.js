'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { permit } = require('../middleware/rbac');
const { dashboardHandler, reportsHandler, auditHandler } = require('../controllers/report.controller');

const router = express.Router();

const facilityQuery = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
});
const reportQuery = facilityQuery.extend({
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
});
const auditQuery = reportQuery.extend({
  action: z
    .enum([
      'LOGIN', 'LOGIN_FAILED', 'USER_CREATE', 'ENTRY', 'CHECKOUT',
      'CHECKOUT_CONFIRM', 'PAYMENT_CREATE', 'PAYMENT_VOID', 'SLOT_UPDATE',
    ])
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

router.get('/dashboard', permit('dashboard:read'), validate(facilityQuery, 'query'), dashboardHandler);
router.get('/reports', permit('reports:read'), validate(reportQuery, 'query'), reportsHandler);
router.get('/audit-logs', permit('audit:read'), validate(auditQuery, 'query'), auditHandler);

module.exports = router;
