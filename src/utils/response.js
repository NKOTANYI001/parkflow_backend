'use strict';

/** Consistent success shape: { success: true, data }. */
function ok(res, data, status = 200, meta) {
  const payload = { success: true, data };
  if (meta) payload.meta = meta;
  return res.status(status).json(payload);
}

module.exports = { ok };
