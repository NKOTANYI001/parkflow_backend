'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { permit } = require('../middleware/rbac');
const {
  createPaymentHandler,
  receiptHandler,
  voidHandler,
  listPaymentsHandler,
} = require('../controllers/payment.controller');

const router = express.Router();

const paymentSchema = z.object({
  sessionId: z.number().int().positive(),
  method: z.enum(['CASH', 'MOBILE_MONEY']),
  amount: z.number().min(0).max(1000000),
  simulateFailure: z.boolean().optional(),
});

const idParam = z.object({ paymentId: z.coerce.number().int().positive() });
const voidSchema = z.object({ reason: z.string().trim().min(3).max(200) });
const listQuery = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
  status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'VOIDED']).optional(),
});

router.post('/', permit('payments:create'), validate(paymentSchema), createPaymentHandler);
router.get('/', permit('payments:receipt'), validate(listQuery, 'query'), listPaymentsHandler);
router.get('/:paymentId/receipt', permit('payments:receipt'), validate(idParam, 'params'), receiptHandler);
router.post('/:paymentId/void', permit('payments:void'), validate(idParam, 'params'), validate(voidSchema), voidHandler);

module.exports = router;
