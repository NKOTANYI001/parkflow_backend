-- ParkFlow demo seed. Idempotent (INSERT OR IGNORE with stable keys).
-- All four users share the bcrypt hash of "Parkflow123!" (cost 10).

INSERT OR IGNORE INTO roles (id, name, description) VALUES
  (1, 'OWNER', 'Full system access'),
  (2, 'MANAGER', 'Facility operations, reports, void payments'),
  (3, 'ATTENDANT', 'Register vehicle entries, view slots and sessions'),
  (4, 'CASHIER', 'Check-out and payments');

INSERT OR IGNORE INTO facilities (id, code, name, address, floors) VALUES
  (1, 'RIV', 'Riverside Garage', 'Riverside Drive, Ground level', 1),
  (2, 'HIL', 'Hillview Lot', 'Hillview Avenue, Levels 1-2', 2);

INSERT OR IGNORE INTO users (id, role_id, name, email, password_hash, status) VALUES
  (1, 1, 'Amina Owner',    'owner@parkflow.app',     '$2b$10$eRFLpaR6I0/yNYn1IgTDP.Zv.AkoksHrM8aTcK8D9MQLzbsbz34de', 'ACTIVE'),
  (2, 2, 'Grace Manager',  'manager@parkflow.app',   '$2b$10$eRFLpaR6I0/yNYn1IgTDP.Zv.AkoksHrM8aTcK8D9MQLzbsbz34de', 'ACTIVE'),
  (3, 3, 'Samuel Attendant','attendant@parkflow.app','$2b$10$eRFLpaR6I0/yNYn1IgTDP.Zv.AkoksHrM8aTcK8D9MQLzbsbz34de', 'ACTIVE'),
  (4, 4, 'Joel Cashier',   'cashier@parkflow.app',   '$2b$10$eRFLpaR6I0/yNYn1IgTDP.Zv.AkoksHrM8aTcK8D9MQLzbsbz34de', 'ACTIVE');

INSERT OR IGNORE INTO user_facilities (user_id, facility_id) VALUES
  (1, 1), (1, 2),
  (2, 1), (2, 2),
  (3, 1),
  (4, 1);

-- 12 slots: A1-A6, B1-B6 at Riverside Garage.
INSERT OR IGNORE INTO slots (id, facility_id, code, zone, slot_type, floor_label, status, accepted_types) VALUES
  (1,  1, 'A1', 'A', 'STANDARD', 'Ground level', 'OCCUPIED',       'CAR,BIKE'),
  (2,  1, 'A2', 'A', 'STANDARD', 'Ground level', 'AVAILABLE',      'CAR,BIKE'),
  (3,  1, 'A3', 'A', 'COMPACT',  'Ground level', 'OCCUPIED',       'CAR,BIKE'),
  (4,  1, 'A4', 'A', 'LARGE',    'Ground level', 'AVAILABLE',      'CAR,BIKE,VAN'),
  (5,  1, 'A5', 'A', 'LARGE',    'Ground level', 'AVAILABLE',      'CAR,BIKE,VAN'),
  (6,  1, 'A6', 'A', 'ACCESSIBLE','Ground level','OUT_OF_SERVICE', 'CAR,BIKE,VAN'),
  (7,  1, 'B1', 'B', 'STANDARD', 'Ground level', 'AVAILABLE',      'CAR,BIKE'),
  (8,  1, 'B2', 'B', 'STANDARD', 'Ground level', 'OCCUPIED',       'CAR,BIKE'),
  (9,  1, 'B3', 'B', 'COMPACT',  'Ground level', 'AVAILABLE',      'CAR,BIKE'),
  (10, 1, 'B4', 'B', 'LARGE',    'Ground level', 'AVAILABLE',      'CAR,VAN'),
  (11, 1, 'B5', 'B', 'LARGE',    'Ground level', 'OCCUPIED',       'CAR,VAN'),
  (12, 1, 'B6', 'B', 'STANDARD', 'Ground level', 'RESERVED',       'CAR,VAN');

INSERT OR IGNORE INTO vehicles (id, plate, vehicle_type, phone, photo_url) VALUES
  (1, 'KDA 482L', 'CAR',  '+254712345678', NULL),
  (2, 'KBZ 917K', 'BIKE', NULL,            NULL),
  (3, 'KCN 205M', 'VAN',  NULL,            NULL),
  (4, 'KDH 638P', 'CAR',  NULL,            NULL),
  (5, 'KAA 100A', 'CAR',  NULL,            NULL),
  (6, 'KBB 220B', 'BIKE', NULL,            NULL),
  (7, 'KCC 330C', 'VAN',  NULL,            NULL);

-- Active sessions (their slots are OCCUPIED above).
INSERT OR IGNORE INTO parking_sessions
  (id, ticket_number, vehicle_id, slot_id, facility_id, plate, vehicle_type, phone, entry_time, status, created_by) VALUES
  (1, 'PF-SEED-0001', 1, 1,  1, 'KDA 482L', 'CAR',  '+254712345678',
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-42 minutes'),  'ACTIVE', 3),
  (2, 'PF-SEED-0002', 2, 3,  1, 'KBZ 917K', 'BIKE', NULL,
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-78 minutes'),  'ACTIVE', 3),
  (3, 'PF-SEED-0003', 3, 11, 1, 'KCN 205M', 'VAN',  NULL,
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-135 minutes'), 'ACTIVE', 3),
  (4, 'PF-SEED-0004', 4, 8,  1, 'KDH 638P', 'CAR',  NULL,
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-23 minutes'),  'ACTIVE', 3);

-- Completed sessions with fee amounts.
INSERT OR IGNORE INTO parking_sessions
  (id, ticket_number, vehicle_id, slot_id, facility_id, plate, vehicle_type, entry_time,
   exit_time, status, duration_minutes, fee_amount, created_by, completed_by) VALUES
  (5, 'PF-SEED-0005', 5, 2,  1, 'KAA 100A', 'CAR',
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-300 minutes'),
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-180 minutes'), 'COMPLETED', 120, 8.00, 3, 4),
  (6, 'PF-SEED-0006', 6, 9,  1, 'KBB 220B', 'BIKE',
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-240 minutes'),
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-150 minutes'), 'COMPLETED', 90, 3.00, 3, 4),
  (7, 'PF-SEED-0007', 7, 10, 1, 'KCC 330C', 'VAN',
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-180 minutes'),
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 minutes'),  'COMPLETED', 120, 12.00, 3, 4);

INSERT OR IGNORE INTO payments
  (id, session_id, facility_id, amount, method, reference, status, simulated_result, created_by) VALUES
  (1, 5, 1, 8.00,  'CASH',         'CASH-SEED-0005',        'SUCCESS', NULL,                 4),
  (2, 6, 1, 3.00,  'MOBILE_MONEY','SIM-SEED-0006',         'SUCCESS', 'SIMULATED_SUCCESS', 4),
  (3, 7, 1, 12.00, 'CASH',         'CASH-SEED-0007',        'SUCCESS', NULL,                 4),
  (4, 5, 1, 8.00,  'MOBILE_MONEY','SIM-SEED-0005-FAILED',  'FAILED',  'SIMULATED_FAILURE', 4);

-- Global pricing rules (facility_id NULL applies to all facilities).
INSERT OR IGNORE INTO pricing_rules
  (id, facility_id, vehicle_type, rate_per_hour, minimum_charge, grace_period_minutes, active) VALUES
  (1, NULL, 'CAR',  4.00, 2.00, 10, 1),
  (2, NULL, 'BIKE', 2.00, 2.00, 10, 1),
  (3, NULL, 'VAN',  6.00, 2.00, 10, 1);

INSERT OR IGNORE INTO audit_logs
  (id, user_id, action, entity_type, entity_id, facility_id, details, created_at) VALUES
  (1, 3, 'ENTRY',          'parking_sessions', 1, 1, '{"plate":"KDA 482L","slot":"A1"}',
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-42 minutes')),
  (2, 4, 'CHECKOUT',       'parking_sessions', 7, 1, '{"ticket":"PF-SEED-0007","fee":12.00}',
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 minutes')),
  (3, 4, 'PAYMENT_CREATE', 'payments',         3, 1, '{"reference":"CASH-SEED-0007","amount":12.00}',
     strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 minutes'));
