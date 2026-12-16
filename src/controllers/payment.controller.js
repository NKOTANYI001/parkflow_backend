'use strict';

const { ok } = require('../utils/response');
const { wrap } = require('../middleware/validate');
const { createPayment, confirmPayment, getReceipt, voidPayment, listPayments } = require('../services/payment.service');

const createPaymentHandler = wrap((req, res) => ok(res, createPayment(req.valid.body, req.user), 201));

const confirmPaymentHandler = wrap((req, res) =>
  ok(res, confirmPayment(req.valid.params.paymentId, req.user, req.valid.body)),
);

const receiptHandler = wrap((req, res) =>
  ok(res, { receipt: getReceipt(req.valid.params.paymentId, req.user) }),
);

const voidHandler = wrap((req, res) =>
  ok(res, { payment: voidPayment(req.valid.params.paymentId, req.valid.body.reason, req.user) }),
);

const listPaymentsHandler = wrap((req, res) =>
  ok(res, { payments: listPayments(req.user, req.valid?.query || {}) }),
);

module.exports = { createPaymentHandler, confirmPaymentHandler, receiptHandler, voidHandler, listPaymentsHandler };
