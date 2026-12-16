'use strict';

const { ok } = require('../utils/response');
const { wrap } = require('../middleware/validate');
const { listFacilities, listSlots, availability } = require('../services/parking.service');

const facilitiesHandler = wrap((req, res) => ok(res, { facilities: listFacilities(req.user) }));

const slotsHandler = wrap((req, res) => {
  const { facilityId, status } = req.valid?.query || {};
  ok(res, listSlots(req.user, { facilityId, status }));
});

const availabilityHandler = wrap((req, res) => {
  const { facilityId } = req.valid?.query || {};
  ok(res, { availability: availability(req.user, facilityId) });
});

module.exports = { facilitiesHandler, slotsHandler, availabilityHandler };
