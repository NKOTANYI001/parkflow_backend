'use strict';

function nowIso() {
  return new Date().toISOString();
}

function durationMinutes(startIso, endIso = nowIso()) {
  return Math.max(0, Math.floor((Date.parse(endIso) - Date.parse(startIso)) / 60000));
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

module.exports = { nowIso, durationMinutes, roundMoney };
