'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { permit } = require('../middleware/rbac');
const { createUserHandler } = require('../controllers/user.controller');

const router = express.Router();

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
  role: z.enum(['OWNER', 'MANAGER', 'ATTENDANT', 'CASHIER']),
  facilityIds: z.array(z.number().int().positive()).max(50).default([]),
});

router.post('/', permit('users:create'), validate(createUserSchema), createUserHandler);

module.exports = router;
