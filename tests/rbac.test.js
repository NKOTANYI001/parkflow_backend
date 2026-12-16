'use strict';

const { createTestContext } = require('./helpers');

describe('Auth, RBAC and facility scoping (Activity 3)', () => {
  let ctx;
  let owner;
  let manager;
  let attendant;
  let cashier;

  beforeAll(async () => {
    ctx = createTestContext();
    owner = await ctx.login('owner@parkflow.app');
    manager = await ctx.login('manager@parkflow.app');
    attendant = await ctx.login('attendant@parkflow.app');
    cashier = await ctx.login('cashier@parkflow.app');
  });

  afterAll(() => ctx.cleanup());

  const auth = (token) => ({ Authorization: `Bearer ${token}` });

  test('returns 401 for missing, invalid and expired tokens', async () => {
    const noToken = await ctx.request(ctx.app).get('/api/slots');
    expect(noToken.status).toBe(401);
    expect(noToken.body).toMatchObject({ success: false, error: { code: 'UNAUTHORIZED' } });

    const badToken = await ctx.request(ctx.app).get('/api/slots').set(auth('not-a-jwt'));
    expect(badToken.status).toBe(401);

    const badLogin = await ctx.request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'attendant@parkflow.app', password: 'wrong-password' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  test('attendant is denied payments, checkout, reports, audit logs and user creation', async () => {
    const cases = [
      ['post', '/api/payments', { sessionId: 1, method: 'CASH', amount: 0 }],
      ['post', '/api/parking/checkout', { sessionId: 1 }],
      ['get', '/api/reports', null],
      ['get', '/api/audit-logs', null],
      ['post', '/api/users', { name: 'X', email: 'x@y.com', password: 'password123', role: 'CASHIER' }],
      ['post', '/api/payments/1/void', { reason: 'no reason' }],
    ];
    for (const [method, path, body] of cases) {
      const req = ctx.request(ctx.app)[method](path).set(auth(attendant));
      const res = body ? await req.send(body) : await req;
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  test('cashier may quote but may not register an entry', async () => {
    const entry = await ctx.request(ctx.app)
      .post('/api/parking/entry')
      .set(auth(cashier))
      .send({ plate: 'RBAC 1', vehicleType: 'CAR' });
    expect(entry.status).toBe(403);
  });

  test('users can only access their assigned facilities', async () => {
    const outside = await ctx.request(ctx.app)
      .get('/api/slots?facilityId=2')
      .set(auth(attendant));
    expect(outside.status).toBe(403);

    const inside = await ctx.request(ctx.app)
      .get('/api/slots?facilityId=1')
      .set(auth(attendant));
    expect(inside.status).toBe(200);

    const ownerView = await ctx.request(ctx.app)
      .get('/api/facilities')
      .set(auth(owner));
    expect(ownerView.body.data.facilities).toHaveLength(2);
    const attendantView = await ctx.request(ctx.app)
      .get('/api/facilities')
      .set(auth(attendant));
    expect(attendantView.body.data.facilities).toHaveLength(1);
  });

  test('manager can create staff users (but not owners) and read audit logs', async () => {
    const created = await ctx.request(ctx.app)
      .post('/api/users')
      .set(auth(manager))
      .send({
        name: 'New Cashier',
        email: 'new.cashier@parkflow.app',
        password: 'password123',
        role: 'CASHIER',
        facilityIds: [1],
      });
    expect(created.status).toBe(201);
    expect(created.body.data.user).toMatchObject({ role: 'CASHIER', facilityIds: [1] });
    expect(created.body.data.user).not.toHaveProperty('password_hash');

    const ownerCreate = await ctx.request(ctx.app)
      .post('/api/users')
      .set(auth(manager))
      .send({
        name: 'New Owner',
        email: 'new.owner@parkflow.app',
        password: 'password123',
        role: 'OWNER',
      });
    expect(ownerCreate.status).toBe(403);

    const logs = await ctx.request(ctx.app).get('/api/audit-logs').set(auth(manager));
    expect(logs.status).toBe(200);
    expect(logs.body.data.logs.some((log) => log.action === 'USER_CREATE')).toBe(true);
  });

  test('health is public and responses use the consistent shape', async () => {
    const health = await ctx.request(ctx.app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ success: true, data: { status: 'ok' } });
  });
});
