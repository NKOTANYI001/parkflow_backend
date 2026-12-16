'use strict';

const { badRequest } = require('../utils/errors');

/** zod validation for body/query/params; parsed values are exposed on req.valid. */
function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source] ?? {});
    if (!result.success) {
      return next(
        badRequest(
          'Validation failed',
          result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        ),
      );
    }
    req.valid = { ...(req.valid || {}), [source]: result.data };
    return next();
  };
}

/** Catches thrown AppErrors from synchronous controllers/handlers. */
function wrap(handler) {
  return (req, res, next) => {
    try {
      return handler(req, res, next);
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { validate, wrap };
