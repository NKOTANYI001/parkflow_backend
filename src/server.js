'use strict';

const config = require('./config');
const { createApp } = require('./app');

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(`ParkFlow API listening on port ${config.port} (${config.env})`);
});

module.exports = { app, server };
