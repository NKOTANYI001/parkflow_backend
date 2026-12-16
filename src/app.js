'use strict';

const path = require('node:path');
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
  // Set TRUST_PROXY=1 when running behind a single reverse proxy / tunnel so
  // express-rate-limit can use the forwarded client IP instead of throwing.
  app.set('trust proxy', Number(process.env.TRUST_PROXY || 0));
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

  // Optional single-origin demo hosting: serve the built React app from the API
  // process (set SERVE_STATIC_DIR to the frontend's dist/ folder). The SPA
  // fallback must not swallow /api routes.
  const staticDir = process.env.SERVE_STATIC_DIR;
  if (staticDir) {
    const root = path.resolve(staticDir);
    app.use(express.static(root));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      return res.sendFile(path.join(root, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
