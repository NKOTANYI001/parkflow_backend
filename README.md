# ParkFlow Backend

REST API for the ParkFlow parking management app. Node.js + Express (JavaScript),
SQLite via `better-sqlite3`, JWT auth with role-based and facility-scoped access
control, transactional vehicle entry / check-out, simulated payments, dashboards,
reports and an audit trail.

This backend sits next to the React/Vite frontend (`DSE-REACT-EXAM`). The frontend
integration notes live in that project's `INTEGRATION.md`.

---

## 1. Tech stack

| Concern | Choice |
| --- | --- |
| Runtime | Node.js 20+ (developed/tested on Node 22) |
| HTTP | Express 4 |
| Database | SQLite 3 via `better-sqlite3` (synchronous, embedded, ACID) |
| Schema | Versioned SQL migrations in `migrations/`, SQL seeds in `seeds/` |
| Auth | `bcrypt` password hashing + `jsonwebtoken` (Bearer JWT) |
| Validation | `zod` schemas on every request body/query |
| Security | `helmet`, origin-restricted `cors`, `express-rate-limit` |
| Tests | Jest + Supertest (isolated temporary SQLite database) |

### Why SQLite / better-sqlite3

- **Zero setup for an exam / single-instance deployment**: the whole database is a
  file (`DB_PATH`), no server, daemon or credentials to provision. Migrations and
  seeds are plain SQL files that can be reviewed like any other source file.
- **Real transactions**: `better-sqlite3` exposes `db.transaction()`, which maps
  directly to `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`. Entry, payment and
  check-out operations are multi-statement invariants, so they must be atomic.
- **Real referential integrity**: `PRAGMA foreign_keys = ON` plus explicit FK,
  `UNIQUE`, `CHECK` and partial-unique indexes let the database enforce business
  rules (one active session per plate, one successful payment per session, one
  slot code per facility) even if a service bug bypasses a check.
- **Synchronous, parameterized API**: `db.prepare(sql).run(...namedParams)` makes
  it straightforward to use *only* parameterized queries; there is no string
  interpolation of user input anywhere in this codebase.
- WAL mode gives concurrent readers while the single writer is serialized by
  SQLite's transaction mechanism.

For a horizontally scaled production deployment a client/server database
(PostgreSQL) would be preferable, but for this scope SQLite gives stronger
guarantees with far less infrastructure.

---

## 2. Requirements & quick start

```bash
cd Shami_Tresor_ParkFlow_Backend
npm install
cp .env.example .env          # Windows: copy .env.example .env
npm run setup                 # migrations + seed (idempotent)
npm run dev                   # http://localhost:4000
```

Verify:

```bash
curl http://localhost:4000/api/health
```

Useful seeded accounts (all password `Parkflow123!`):

| Role | Email |
| --- | --- |
| Owner | `owner@parkflow.app` |
| Manager | `manager@parkflow.app` |
| Attendant | `attendant@parkflow.app` |
| Cashier | `cashier@parkflow.app` |

### Scripts

| Script | Description |
| --- | --- |
| `npm start` | Start the API (`node src/server.js`) |
| `npm run dev` | Start with `node --watch` auto-reload |
| `npm run migrate` | Apply pending SQL migrations |
| `npm run seed` | Apply SQL seed files (idempotent) |
| `npm run setup` | `migrate` + `seed` |
| `npm test` | Jest + Supertest suite (`--runInBand`) |
| `npm run lint` | Syntax check the entry point |

### Configuration (`.env`)

| Variable | Example | Notes |
| --- | --- | --- |
| `PORT` | `4000` | API port |
| `NODE_ENV` | `development` | `development`, `test`, `production` |
| `JWT_SECRET` | long random string | **Required in production** (≥32 chars) |
| `JWT_EXPIRES_IN` | `8h` | `jsonwebtoken` duration |
| `DB_PATH` | `./data/parkflow.db` | SQLite file path |
| `CORS_ORIGIN` | `http://localhost:5173` | Exact allowed browser origin |

Production is configured **through the environment only**: `PORT`, `JWT_SECRET`,
`DB_PATH` and `CORS_ORIGIN` are mandatory and the app refuses to boot without
them. `.env` and `*.db` files are git-ignored; `.env.example` has no secrets.

---

## 3. Project structure

```
Shami_Tresor_ParkFlow_Backend/
├── migrations/001_initial.sql       # schema (10 tables + indexes)
├── seeds/001_seed.sql               # deterministic demo data
├── docs/parkflow.postman_collection.json
├── tests/                          # Jest + Supertest
│   ├── helpers.js                  # isolated DB + API client
│   ├── entry.test.js               # entry rules
│   ├── payment.test.js             # payment-before-release
│   └── rbac.test.js                # RBAC denial
└── src/
    ├── server.js                   # bootstrap
    ├── app.js                      # express app factory
    ├── config/index.js             # env config
    ├── db/                         # connection, migrate.js, seed.js
    ├── middleware/                 # auth, rbac, validate, errorHandler,
    │                               # rateLimit, audit
    ├── services/                   # business logic + SQL transactions
    ├── controllers/                # thin HTTP layer
    ├── routes/                     # route definitions
    └── utils/                      # response shape, errors, tickets, time
```

---

## 4. Database schema

Ten tables (`migrations/001_initial.sql`):

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `roles` | `OWNER`, `MANAGER`, `ATTENDANT`, `CASHIER` | `name UNIQUE` |
| `users` | Staff accounts | `email UNIQUE`, FK `role_id`, `status CHECK` |
| `facilities` | Parking sites | `code UNIQUE` |
| `user_facilities` | Facility assignment / scoping | `PK(user_id, facility_id)`, FKs |
| `slots` | Bays | `UNIQUE(facility_id, code)`, `status CHECK`, `slot_type CHECK` |
| `vehicles` | Plate registry | `plate UNIQUE`, `vehicle_type CHECK` |
| `parking_sessions` | Entry → check-out lifecycle | `ticket_number UNIQUE`, FKs, `status CHECK`, partial unique index on `(plate, status='ACTIVE')` |
| `payments` | Cash / simulated mobile money | `reference UNIQUE`, amount CHECK, partial unique index on `session_id WHERE status='SUCCESS'` |
| `pricing_rules` | Rate per vehicle type | vehicle type CHECK, rate/minimum/grace CHECK |
| `audit_logs` | Who did what, when | FK user, action CHECK |

Indexes: `vehicles.plate`, `parking_sessions.plate`, `parking_sessions.status`,
`parking_sessions.entry_time`, `parking_sessions.exit_time`,
`parking_sessions.facility_id`, `slots.status`, `slots.facility_id`,
`payments.status`, `payments.created_at`, `payments.session_id`,
`audit_logs.created_at`, `audit_logs.user_id` and a composite
`(facility_id, entry_time)` for reports.

`PRAGMA foreign_keys = ON` is set on every connection; `journal_mode = WAL`.
Migrations are tracked in `_migrations` and applied inside a transaction; seed
files use `INSERT OR IGNORE` with stable natural keys, so `npm run setup` is safe
to re-run.

---

## 5. Auth, RBAC and facility scoping

`POST /api/auth/login` verifies the bcrypt hash and returns a signed JWT plus a
safe user projection (no hash, no secrets). All other routes require
`Authorization: Bearer <token>`; the auth middleware returns **401** for a
missing/invalid/expired token and **403** for a role or facility permission
failure.

| Role | Permissions |
| --- | --- |
| `OWNER` | everything |
| `MANAGER` | facility ops, slots, sessions, entry, checkout, payments, void payments, confirm check-out, reports, audit logs, create users |
| `ATTENDANT` | view facilities/slots/sessions/availability, register vehicle entry |
| `CASHIER` | view slots/sessions, checkout quote, create payments, receipts |

Every query is additionally scoped to the facilities in `user_facilities`
(OWNER sees all). Requesting a facility outside that set yields 403.

---

## 6. API documentation

Base URL: `http://localhost:4000/api` (set `baseUrl` in the Postman collection).
Every response uses one consistent shape:

```json
{ "success": true,  "data": { } }
{ "success": false, "error": { "code": "CONFLICT", "message": "...", "details": [ ] } }
```

Status codes: `200` success, `201` created, `400` validation, `401`
unauthenticated, `403` forbidden, `404` not found, `409` business conflict,
`429` rate limited, `500` internal.

| Method | Path | Auth / permission | Request | Response `data` |
| --- | --- | --- | --- | --- |
| GET | `/health` | public | — | `{status, service, timestamp}` |
| POST | `/auth/login` | public (stricter rate limit) | `{email,password}` | `{token, expiresIn, user}` |
| GET | `/auth/me` | any | — | `{user, facilities}` |
| POST | `/users` | OWNER, MANAGER | `{name,email,password,role,facilityIds}` | `{user}` (created) |
| GET | `/facilities` | any | — | `{facilities:[...]}` |
| GET | `/slots` | any | `?facilityId=&status=` | `{slots, counts}` |
| GET | `/availability` | any | `?facilityId=` | `{facility, total, available, occupied, outOfService, occupancyRate}` |
| POST | `/parking/entry` | ATTENDANT, MANAGER, OWNER | `{plate,vehicleType,phone?,slotId?,photoUrl?}` | `{session, ticket}` |
| GET | `/parking/sessions` | any | `?search=&facilityId=` | `{sessions}` (search by plate, ticket or slot code) |
| GET | `/parking/sessions/:id/quote` | CASHIER, MANAGER, OWNER | — | fee quote |
| POST | `/parking/checkout` | CASHIER, MANAGER, OWNER | `{sessionId}` | fee quote (no state change) |
| POST | `/parking/confirm` | MANAGER, OWNER | `{sessionId,reason}` | completes session without payment |
| POST | `/payments` | CASHIER, MANAGER, OWNER | `{sessionId,method,amount,simulateFailure?,simulatePending?}` | `{payment, session, slot, quote, receipt}` |
| POST | `/payments/:id/confirm` | CASHIER, MANAGER, OWNER | `{simulateFailure?}` | settles a `PENDING` payment → `{payment, session, slot, receipt}` |
| GET | `/payments` | CASHIER, MANAGER, OWNER | `?facilityId=&status=` | `{payments}` |
| GET | `/payments/:id/receipt` | any (scoped) | — | `{receipt}` |
| POST | `/payments/:id/void` | MANAGER, OWNER | `{reason}` | `{payment}` (VOIDED) |
| GET | `/dashboard` | any | `?facilityId=` | KPI + payment summary |
| GET | `/reports` | MANAGER, OWNER | `?from=&to=&facilityId=` | sessions, revenue, payment breakdown |
| GET | `/audit-logs` | MANAGER, OWNER | `?from=&to=&action=&limit=` | `{logs}` |

### Example: login

```http
POST /api/auth/login
Content-Type: application/json

{ "email": "attendant@parkflow.app", "password": "Parkflow123!" }
```

```json
{
  "success": true,
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIs...",
    "expiresIn": "8h",
    "user": {
      "id": 3,
      "name": "Samuel Attendant",
      "email": "attendant@parkflow.app",
      "role": "ATTENDANT",
      "facilityIds": [1]
    }
  }
}
```

### Example: register an entry (one transaction)

```http
POST /api/parking/entry
Authorization: Bearer <attendant token>
Content-Type: application/json

{ "plate": "RAD 528B", "vehicleType": "CAR", "phone": "+254712345678" }
```

```json
{
  "success": true,
  "data": {
    "session": {
      "id": 9,
      "ticketNumber": "PF-20261216-0009",
      "plate": "RAD 528B",
      "slotId": 2,
      "slotCode": "A2",
      "vehicleType": "CAR",
      "entryTime": "2026-12-16T09:41:00.000Z",
      "status": "ACTIVE"
    },
    "ticket": "PF-20261216-0009"
  }
}
```

Invalid requests return e.g. `409 CONFLICT` with
`"Plate already has an active session"` or `"Slot is not available"`.

### Example: checkout quote → payment → receipt

```http
POST /api/parking/checkout   { "sessionId": 9 }
→ { "data": { "sessionId": 9, "ticketNumber": "...", "durationMinutes": 95,
              "billableMinutes": 85, "ratePerHour": 4, "minimumCharge": 2,
              "gracePeriodMinutes": 10, "fee": 5.67 } }

POST /api/payments
{ "sessionId": 9, "method": "CASH", "amount": 5.67 }
→ { "data": { "payment": {"status":"SUCCESS", "reference":"CASH-..."},
              "session": {"status":"COMPLETED"}, "slot": {"status":"AVAILABLE"},
              "receipt": {...} } }
```

`MOBILE_MONEY` returns a simulated (`SIM-*`) reference and a `SIMULATED_SUCCESS`
result; it never contacts a real provider. All four statuses in the schema are
reachable through the API:

| Status | How |
| --- | --- |
| `SUCCESS` | `CASH` payment, or `MOBILE_MONEY` without a simulation flag |
| `FAILED` | `simulateFailure: true` (or confirming a `PENDING` payment with `simulateFailure: true`) |
| `PENDING` | `simulatePending: true` on `MOBILE_MONEY`; settle with `POST /payments/:id/confirm` |
| `VOIDED` | `POST /payments/:id/void` (manager/owner accounting correction) |

`simulateFailure: true` produces a `FAILED` payment and leaves the session and
slot untouched. `simulatePending: true` produces a `PENDING` payment that also
leaves them untouched; only `POST /payments/:id/confirm` settling it to
`SUCCESS` completes the session and frees the slot. A session and its slot are
released **only** after a `SUCCESS` payment (or manager confirmation), and the
payment insert/update + session update + slot update + audit rows are committed
in a single transaction.

---

## 7. Security

- Parameterized SQL only (named parameters), no string-built queries.
- `helmet` security headers, `cors` restricted to `CORS_ORIGIN`, JSON body limit.
- Global rate limit (300 requests / 15 min per IP) + stricter login rate limit
  (10 failed attempts / 15 min per IP), both returning `429 RATE_LIMITED`.
- `zod` validation for bodies, params and queries; centralized error handler with
  a consistent response shape and no stack traces, secrets or SQL in responses.
- bcrypt password hashes, short-lived JWTs, no password/token in audit details or
  logs; production refuses to boot with missing/weak env config.

## 8. Tests

```bash
npm test
```

Each test file boots an isolated temporary SQLite database (migrate + seed) and
uses Supertest against the Express app, so no `.env` or running server is needed.
Coverage includes: entry rejects an occupied slot / duplicate active plate and
runs atomically, slot is released only after a SUCCESS payment (including a
`PENDING` mobile-money payment that is later confirmed), duplicate SUCCESS
payments are rejected, and RBAC denies an Attendant creating a payment and
denies facility access outside the user's assignment.

## 9. Postman

Import `docs/parkflow.postman_collection.json`. Set the `baseUrl` variable to
`http://localhost:4000/api`; the Login request saves the JWT into the `token`
collection variable, used by all other requests.

## 10. Production / deployment (Railway)

The repo contains a `Dockerfile` and `railway.toml` for a Railway Web Service.
SQLite is a file, so the service **must have a persistent Volume**; the image
runs `node src/db/seed.js` (migrations + idempotent seeds) before `node
src/server.js` on every start.

1. Railway → New → **Deploy from GitHub repo** → `NKOTANYI001/parkflow_backend`,
   branch `day2-backend`. The `Dockerfile` is detected automatically.
2. **Variables** (Railway injects `PORT` itself):

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `JWT_SECRET` | 32+ random characters |
   | `JWT_EXPIRES_IN` | `8h` |
   | `DB_PATH` | `/app/data/parkflow.db` |
   | `CORS_ORIGIN` | exact Netlify origin, e.g. `https://<site>.netlify.app` (comma-separated list is supported) |

3. **Volumes** → add a volume with mount path `/app/data`.
4. **Networking** → Generate Domain → `https://<service>.up.railway.app`.
5. Verify: `npm run verify:deploy -- --url https://<service>.up.railway.app/api --origin https://<site>.netlify.app`.
6. On Netlify, set `VITE_API_URL=https://<service>.up.railway.app/api` (Site
   settings → Environment variables) and **redeploy**; Vite bakes it in at build
   time. See the frontend's `INTEGRATION.md` §5.

Production refuses to boot without `PORT`, `JWT_SECRET`, `DB_PATH` and
`CORS_ORIGIN`, and rejects every browser `Origin` not in `CORS_ORIGIN` with 403.
Back up `DB_PATH` (plus `-wal`/`-shm` while running, or use `VACUUM INTO`). No
secrets are committed; CI/CD should inject environment variables only.

Generic (non-Railway) host:

```bash
NODE_ENV=production PORT=4000 JWT_SECRET="<32+ random chars>" \
JWT_EXPIRES_IN=8h DB_PATH=/var/lib/parkflow/parkflow.db \
CORS_ORIGIN=https://parkflow.example.com npm run setup
NODE_ENV=production ... npm start
```

Serve behind HTTPS (reverse proxy).
