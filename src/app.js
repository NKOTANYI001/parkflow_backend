'use strict';

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const config = require('./config');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { AppError } = require('./utils/errors');
const { globalLimiter } = require('./middleware/rateLimit');
const routes = require('./routes');

const allowedOrigins = config.corsOrigin.split(',').map((origin) => origin.trim()).filter(Boolean);

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // No Origin header (curl, server-to-server, health checks) is allowed.
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new AppError(403, 'FORBIDDEN', 'Origin not allowed by CORS'));
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      maxAge: 600,
    }),
  );
  app.use(globalLimiter);
  app.use(express.json({ limit: '256kb' }));
  app.use('/api', routes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
