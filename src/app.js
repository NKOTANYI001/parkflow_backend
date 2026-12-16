'use strict';

const express = require('express');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { ok } = require('./utils/response');

function createApp() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (req, res) =>
    ok(res, { status: 'ok', service: 'parkflow-api', timestamp: new Date().toISOString() }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
