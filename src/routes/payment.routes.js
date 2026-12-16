'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { permit } = require('../middleware/rbac');
const {
  createPaymentHandler,
  confirmPaymentHandler,
  receiptHandler,
  voidHandler,
  listPaymentsHandler,
} = require('../controllers/payment.controller');

const router = express.Router();

const paymentSchema = z
  .object({
    sessionId: z.number().int().positive(),
    method: z.enum(['CASH', 'MOBILE_MONEY']),
    amount: z.number().min(0).max(1000000),
    simulateFailure: z.boolean().optional(),
    simulatePending: z.boolean().optional(),
  })
  .refine((value) => !(value.simulateFailure && value.simulatePending), {
    message: 'simulateFailure and simulatePending cannot both be true',
  });

const idParam = z.object({ paymentId: z.coerce.number().int().positive() });
const voidSchema = z.object({ reason: z.string().trim().min(3).max(200) });
const confirmSchema = z.object({ simulateFailure: z.boolean().optional() });
const listQuery = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
  status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'VOIDED']).optional(),
});

router.post('/', permit('payments:create'), validate(paymentSchema), createPaymentHandler);
router.get('/', permit('payments:receipt'), validate(listQuery, 'query'), listPaymentsHandler);
router.get('/:paymentId/receipt', permit('payments:receipt'), validate(idParam, 'params'), receiptHandler);
router.post('/:paymentId/void', permit('payments:void'), validate(idParam, 'params'), validate(voidSchema), voidHandler);
router.post(
  '/:paymentId/confirm',
  permit('payments:create'),
  validate(idParam, 'params'),
  validate(confirmSchema),
  confirmPaymentHandler,
);

module.exports = router;
