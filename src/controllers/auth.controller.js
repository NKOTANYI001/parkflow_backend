'use strict';

const { ok } = require('../utils/response');
const { login, safeUser } = require('../services/auth.service');
const { wrap } = require('../middleware/validate');

const loginHandler = wrap((req, res) => ok(res, login(req.valid.body)));

const meHandler = wrap((req, res) => ok(res, { user: safeUser(req.user), facilities: req.user.facilityIds }));

module.exports = { loginHandler, meHandler };
