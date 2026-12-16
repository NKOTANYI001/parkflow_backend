'use strict';

const { createTestContext } = require('./helpers');

describe('Payment-before-release rule (Activity 5)', () => {
  let ctx;
  let attendant;
  let cashier;
  let manager;

  beforeAll(async () => {
    ctx = createTestContext();
    attendant = await ctx.login('attendant@parkflow.app');
    cashier = await ctx.login('cashier@parkflow.app');
    manager = await ctx.login('manager@parkflow.app');
  });

  afterAll(() => ctx.cleanup());

  const auth = (token) => ({ Authorization: `Bearer ${token}` });
  const enter = (plate) =>
    ctx.request(ctx.app)
      .post('/api/parking/entry')
      .set(auth(attendant))
      .send({ plate, vehicleType: 'CAR' });
  const pay = (payload) =>
    ctx.request(ctx.app).post('/api/payments').set(auth(cashier)).send(payload);
  const slotState = async (slotId) => {
    const res = await ctx.request(ctx.app).get('/api/slots').set(auth(attendant));
    return res.body.data.slots.find((slot) => slot.id === slotId);
  };
  const sessionState = async (sessionId) => {
    const res = await ctx.request(ctx.app).get('/api/parking/sessions').set(auth(attendant));
    return res.body.data.sessions.find((session) => session.id === sessionId);
  };

  test('slot stays OCCUPIED until a SUCCESS payment (quote + wrong amount + FAILED)', async () => {
    const entry = await enter('PAY 100');
    expect(entry.status).toBe(201);
    const { id: sessionId, slotId } = entry.body.data.session;

    const quote = await ctx.request(ctx.app)
      .post('/api/parking/checkout')
      .set(auth(cashier))
      .send({ sessionId });
    expect(quote.status).toBe(200);
    expect(quote.body.data.quote).toHaveProperty('fee');
    expect(quote.body.data.quote.gracePeriodMinutes).toBe(10);

    const wrong = await pay({ sessionId, method: 'CASH', amount: 999 });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/does not match the calculated fee/);

    const failed = await pay({
      sessionId,
      method: 'MOBILE_MONEY',
      amount: quote.body.data.quote.fee,
      simulateFailure: true,
    });
    expect(failed.status).toBe(201);
    expect(failed.body.data.payment).toMatchObject({
      status: 'FAILED',
      simulatedResult: 'SIMULATED_FAILURE',
    });
    expect(failed.body.data.slot).toBeNull();
    expect(failed.body.data.receipt).toBeNull();
    expect((await slotState(slotId)).status).toBe('OCCUPIED');
    expect((await sessionState(sessionId)).status).toBe('ACTIVE');

    // SUCCESS payment completes the session and frees the slot in one transaction.
    const success = await pay({ sessionId, method: 'CASH', amount: quote.body.data.quote.fee });
    expect(success.status).toBe(201);
    expect(success.body.data.payment.status).toBe('SUCCESS');
    expect(success.body.data.session.status).toBe('COMPLETED');
    expect(success.body.data.slot).toMatchObject({ status: 'AVAILABLE' });
    expect((await slotState(slotId)).status).toBe('AVAILABLE');
    expect(await sessionState(sessionId)).toBeUndefined();
    expect(success.body.data.receipt).toMatchObject({
      amount: quote.body.data.quote.fee,
      reference: success.body.data.payment.reference,
    });

    const receipt = await ctx.request(ctx.app)
      .get(`/api/payments/${success.body.data.payment.id}/receipt`)
      .set(auth(cashier));
    expect(receipt.status).toBe(200);
    expect(receipt.body.data.receipt.receiptNumber).toBe(success.body.data.receipt.receiptNumber);

    const duplicate = await pay({ sessionId, method: 'CASH', amount: quote.body.data.quote.fee });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');
  });

  test('PENDING mobile money keeps the slot until it is confirmed SUCCESS', async () => {
    const entry = await enter('PAY 150');
    const { id: sessionId, slotId } = entry.body.data.session;
    const quote = await ctx.request(ctx.app)
      .post('/api/parking/checkout')
      .set(auth(cashier))
      .send({ sessionId });
    const fee = quote.body.data.quote.fee;

    const pending = await pay({
      sessionId,
      method: 'MOBILE_MONEY',
      amount: fee,
      simulatePending: true,
    });
    expect(pending.status).toBe(201);
    expect(pending.body.data.payment).toMatchObject({
      status: 'PENDING',
      simulatedResult: 'SIMULATED_PENDING',
    });
    expect(pending.body.data.session.status).toBe('ACTIVE');
    expect(pending.body.data.slot).toBeNull();
    expect((await slotState(slotId)).status).toBe('OCCUPIED');

    const conflict = await pay({
      sessionId,
      method: 'MOBILE_MONEY',
      amount: fee,
      simulateFailure: true,
      simulatePending: true,
    });
    expect(conflict.status).toBe(400);

    const confirm = await ctx.request(ctx.app)
      .post(`/api/payments/${pending.body.data.payment.id}/confirm`)
      .set(auth(cashier))
      .send({});
    expect(confirm.status).toBe(200);
    expect(confirm.body.data.payment.status).toBe('SUCCESS');
    expect(confirm.body.data.session.status).toBe('COMPLETED');
    expect(confirm.body.data.slot).toMatchObject({ status: 'AVAILABLE' });
    expect((await slotState(slotId)).status).toBe('AVAILABLE');
    expect(confirm.body.data.receipt).toMatchObject({
      amount: fee,
      reference: pending.body.data.payment.reference,
    });

    const again = await ctx.request(ctx.app)
      .post(`/api/payments/${pending.body.data.payment.id}/confirm`)
      .set(auth(cashier))
      .send({});
    expect(again.status).toBe(409);
  });

  test('manager can void a payment and confirm a check-out without a payment', async () => {
    const entry = await enter('PAY 200');
    const { id: sessionId, slotId } = entry.body.data.session;
    const quote = await ctx.request(ctx.app)
      .post('/api/parking/checkout')
      .set(auth(cashier))
      .send({ sessionId });
    const success = await pay({ sessionId, method: 'MOBILE_MONEY', amount: quote.body.data.quote.fee });
    expect(success.body.data.payment.simulatedResult).toBe('SIMULATED_SUCCESS');
    expect((await slotState(slotId)).status).toBe('AVAILABLE');

    const voided = await ctx.request(ctx.app)
      .post(`/api/payments/${success.body.data.payment.id}/void`)
      .set(auth(manager))
      .send({ reason: 'Incorrect receipt printed' });
    expect(voided.status).toBe(200);
    expect(voided.body.data.payment.status).toBe('VOIDED');

    const second = await enter('PAY 300');
    const confirm = await ctx.request(ctx.app)
      .post('/api/parking/confirm')
      .set(auth(manager))
      .send({ sessionId: second.body.data.session.id, reason: 'Manager waiver approved' });
    expect(confirm.status).toBe(200);
    expect(confirm.body.data.session.status).toBe('COMPLETED');
    expect(confirm.body.data.slot.status).toBe('AVAILABLE');
    expect((await slotState(second.body.data.session.slotId)).status).toBe('AVAILABLE');
  });
});
