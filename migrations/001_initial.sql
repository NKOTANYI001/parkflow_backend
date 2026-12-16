-- ParkFlow schema v1
-- SQLite (better-sqlite3). All writes in the application use parameterized queries.

CREATE TABLE IF NOT EXISTS roles (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE CHECK (name IN ('OWNER','MANAGER','ATTENDANT','CASHIER')),
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS facilities (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  address    TEXT NOT NULL DEFAULT '',
  floors     INTEGER NOT NULL DEFAULT 1 CHECK (floors >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  role_id       INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS user_facilities (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  facility_id INTEGER NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, facility_id)
);

CREATE TABLE IF NOT EXISTS slots (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  facility_id    INTEGER NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  code           TEXT NOT NULL,
  zone           TEXT NOT NULL CHECK (zone IN ('A','B')),
  slot_type      TEXT NOT NULL DEFAULT 'STANDARD'
                 CHECK (slot_type IN ('STANDARD','COMPACT','ACCESSIBLE','LARGE')),
  floor_label    TEXT NOT NULL DEFAULT 'Ground level',
  status         TEXT NOT NULL DEFAULT 'AVAILABLE'
                 CHECK (status IN ('AVAILABLE','OCCUPIED','RESERVED','OUT_OF_SERVICE')),
  accepted_types TEXT NOT NULL DEFAULT 'CAR,BIKE,VAN',
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (facility_id, code)
);

CREATE TABLE IF NOT EXISTS vehicles (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plate        TEXT NOT NULL UNIQUE,
  vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('CAR','BIKE','VAN')),
  phone        TEXT,
  photo_url    TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS parking_sessions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_number    TEXT NOT NULL UNIQUE,
  vehicle_id       INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
  slot_id          INTEGER NOT NULL REFERENCES slots(id) ON DELETE RESTRICT,
  facility_id      INTEGER NOT NULL REFERENCES facilities(id) ON DELETE RESTRICT,
  plate            TEXT NOT NULL,
  vehicle_type     TEXT NOT NULL CHECK (vehicle_type IN ('CAR','BIKE','VAN')),
  phone            TEXT,
  photo_url        TEXT,
  entry_time       TEXT NOT NULL,
  exit_time        TEXT,
  status           TEXT NOT NULL DEFAULT 'ACTIVE'
                   CHECK (status IN ('ACTIVE','COMPLETED','VOIDED')),
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  fee_amount       REAL CHECK (fee_amount IS NULL OR fee_amount >= 0),
  created_by       INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  completed_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (exit_time IS NULL OR exit_time >= entry_time)
);

-- One active session per plate and per slot (partial unique indexes).
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_active_plate
  ON parking_sessions(plate) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_active_slot
  ON parking_sessions(slot_id) WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS payments (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id       INTEGER NOT NULL REFERENCES parking_sessions(id) ON DELETE RESTRICT,
  facility_id      INTEGER NOT NULL REFERENCES facilities(id) ON DELETE RESTRICT,
  amount           REAL NOT NULL CHECK (amount >= 0),
  method           TEXT NOT NULL CHECK (method IN ('CASH','MOBILE_MONEY')),
  reference        TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL
                   CHECK (status IN ('PENDING','SUCCESS','FAILED','VOIDED')),
  simulated_result TEXT,
  void_reason      TEXT,
  created_by       INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  voided_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Only one SUCCESS payment may exist per session, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_success_per_session
  ON payments(session_id) WHERE status = 'SUCCESS';

CREATE TABLE IF NOT EXISTS pricing_rules (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  facility_id          INTEGER REFERENCES facilities(id) ON DELETE CASCADE,
  vehicle_type         TEXT NOT NULL CHECK (vehicle_type IN ('CAR','BIKE','VAN')),
  rate_per_hour        REAL NOT NULL CHECK (rate_per_hour > 0),
  minimum_charge       REAL NOT NULL CHECK (minimum_charge >= 0),
  grace_period_minutes INTEGER NOT NULL DEFAULT 0 CHECK (grace_period_minutes >= 0),
  active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  effective_from       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- NULL facility_id means "global"; COALESCE makes the uniqueness work with NULLs.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_rules_scope
  ON pricing_rules(COALESCE(facility_id, -1), vehicle_type);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL CHECK (action IN (
                'LOGIN','LOGIN_FAILED','USER_CREATE','ENTRY','CHECKOUT',
                'CHECKOUT_CONFIRM','PAYMENT_CREATE','PAYMENT_VOID','SLOT_UPDATE')),
  entity_type TEXT NOT NULL,
  entity_id   INTEGER,
  facility_id INTEGER REFERENCES facilities(id) ON DELETE SET NULL,
  details     TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Indexes on plate, status, dates and facility.
CREATE INDEX IF NOT EXISTS idx_vehicles_plate ON vehicles(plate);
CREATE INDEX IF NOT EXISTS idx_sessions_plate ON parking_sessions(plate);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON parking_sessions(status);
CREATE INDEX IF NOT EXISTS idx_sessions_entry_time ON parking_sessions(entry_time);
CREATE INDEX IF NOT EXISTS idx_sessions_exit_time ON parking_sessions(exit_time);
CREATE INDEX IF NOT EXISTS idx_sessions_facility_entry
  ON parking_sessions(facility_id, entry_time);
CREATE INDEX IF NOT EXISTS idx_slots_status ON slots(status);
CREATE INDEX IF NOT EXISTS idx_slots_facility_status ON slots(facility_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at);
CREATE INDEX IF NOT EXISTS idx_payments_session ON payments(session_id);
CREATE INDEX IF NOT EXISTS idx_payments_facility ON payments(facility_id);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
