'use strict';

const { ok } = require('../utils/response');
const { wrap } = require('../middleware/validate');
const {
  registerEntry,
  listActiveSessions,
  checkoutQuote,
  confirmCheckout,
} = require('../services/parking.service');

const entryHandler = wrap((req, res) => ok(res, registerEntry(req.valid.body, req.user), 201));

const sessionsHandler = wrap((req, res) => {
  const { search, facilityId, status } = req.valid?.query || {};
  ok(res, listActiveSessions(req.user, { search, facilityId, status }));
});

const quoteHandler = wrap((req, res) =>
  ok(res, { quote: checkoutQuote(req.valid.params.sessionId, req.user) }),
);

const checkoutHandler = wrap((req, res) =>
  ok(res, { quote: checkoutQuote(req.valid.body.sessionId, req.user) }),
);

const confirmHandler = wrap((req, res) =>
  ok(res, confirmCheckout(req.valid.body.sessionId, req.valid.body.reason, req.user)),
);

module.exports = { entryHandler, sessionsHandler, quoteHandler, checkoutHandler, confirmHandler };
