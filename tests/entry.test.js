'use strict';

const { createTestContext } = require('./helpers');

describe('Vehicle entry rules (Activity 4)', () => {
  let ctx;
  let attendant;
  let manager;

  beforeAll(async () => {
    ctx = createTestContext();
    attendant = await ctx.login('attendant@parkflow.app');
    manager = await ctx.login('manager@parkflow.app');
  });

  afterAll(() => ctx.cleanup());

  const auth = (token) => ({ Authorization: `Bearer ${token}` });
  const slots = () => ctx.request(ctx.app).get('/api/slots').set(auth(attendant));
  const entry = (payload) =>
    ctx.request(ctx.app).post('/api/parking/entry').set(auth(attendant)).send(payload);

  test('seed has 12 slots: 6 available, 4 occupied, 1 reserved, 1 out of service', async () => {
    const res = await slots();
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.slots).toHaveLength(12);
    expect(res.body.data.counts).toEqual({
      AVAILABLE: 6,
      OCCUPIED: 4,
      RESERVED: 1,
      OUT_OF_SERVICE: 1,
    });
  });

  test('rejects an occupied slot and rolls back atomically', async () => {
    const before = await slots();
    const res = await entry({ plate: 'TST 100', vehicleType: 'CAR', slotId: 1 });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ success: false, error: { code: 'CONFLICT' } });
    const after = await slots();
    expect(after.body.data.counts).toEqual(before.body.data.counts);
    const sessions = await ctx.request(ctx.app).get('/api/parking/sessions').set(auth(attendant));
    expect(sessions.body.data.sessions).toHaveLength(4);
  });

  test('rejects an out-of-service slot', async () => {
    const res = await entry({ plate: 'TST 101', vehicleType: 'CAR', slotId: 6 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/out of service/);
  });

  test('rejects a duplicate active plate', async () => {
    const res = await entry({ plate: 'KDA 482L', vehicleType: 'CAR' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/active session/);
  });

  test('valid entry is one transaction: vehicle + session + slot OCCUPIED + audit', async () => {
    const res = await entry({ plate: 'RAD 528B', vehicleType: 'CAR', phone: '+254712345678' });
    expect(res.status).toBe(201);
    expect(res.body.data.ticket).toMatch(/^PF-\d{8}-[A-F0-9]{8}$/);
    expect(res.body.data.session).toMatchObject({
      plate: 'RAD 528B',
      vehicleType: 'CAR',
      slotCode: 'A2',
      status: 'ACTIVE',
    });
    expect(Date.parse(res.body.data.session.entryTime)).not.toBeNaN();

    const after = await slots();
    expect(after.body.data.counts.AVAILABLE).toBe(5);
    expect(after.body.data.counts.OCCUPIED).toBe(5);
    expect(after.body.data.slots.find((s) => s.code === 'A2')).toMatchObject({
      status: 'OCCUPIED',
      current_plate: 'RAD 528B',
    });

    const sessions = await ctx.request(ctx.app)
      .get('/api/parking/sessions?search=RAD')
      .set(auth(attendant));
    expect(sessions.body.data.sessions).toHaveLength(1);
    expect(sessions.body.data.sessions[0].ticket_number).toBe(res.body.data.ticket);

    const audit = await ctx.request(ctx.app)
      .get('/api/audit-logs?action=ENTRY')
      .set(auth(manager));
    expect(audit.status).toBe(200);
    expect(audit.body.data.logs.some((log) => log.action === 'ENTRY' && log.entity_type === 'parking_sessions')).toBe(true);

    // Registering the same plate again is blocked by the partial unique index.
    const duplicate = await entry({ plate: 'rad 528b', vehicleType: 'CAR' });
    expect(duplicate.status).toBe(409);
  });

  test('validates the request body with zod', async () => {
    const res = await entry({ plate: '!', vehicleType: 'TRUCK' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });
});
