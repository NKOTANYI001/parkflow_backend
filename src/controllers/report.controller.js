'use strict';

const { ok } = require('../utils/response');
const { wrap } = require('../middleware/validate');
const { dashboard, reports, auditLogs } = require('../services/report.service');

const dashboardHandler = wrap((req, res) =>
  ok(res, { dashboard: dashboard(req.user, req.valid?.query || {}) }),
);

const reportsHandler = wrap((req, res) =>
  ok(res, { report: reports(req.user, req.valid?.query || {}) }),
);

const auditHandler = wrap((req, res) =>
  ok(res, { logs: auditLogs(req.user, req.valid?.query || {}) }),
);

module.exports = { dashboardHandler, reportsHandler, auditHandler };
