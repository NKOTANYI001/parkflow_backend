'use strict';

const { ok } = require('../utils/response');
const { createUser } = require('../services/auth.service');
const { wrap } = require('../middleware/validate');

const createUserHandler = wrap((req, res) =>
  ok(res, { user: createUser(req.valid.body, req.user) }, 201),
);

module.exports = { createUserHandler };
