import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('../__tests__/helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('../__tests__/helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset } from '../__tests__/helpers/db.js';
import { loginAs, resetAuth } from '../__tests__/helpers/auth.js';

// Real mailer + mocked transport: admin.js imports mailer.js, which builds its
// transport lazily on first send, so the doMock must land before the app graph.
const previousSmtpHost = process.env.SMTP_HOST;
const sendMail = vi.fn();
vi.doMock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));
const { makeApp } = await import('../__tests__/helpers/app.js');

const app = makeApp();
const RECIPIENTS = /select u\.email, u\.full_name from/;
const ANNOUNCEMENT = { title: 'Scheduled maintenance', message: 'The portal will be down tonight.' };

// Four active users: A and B opted in with an address, C opted out (excluded by
// the recipient query, so the stub never returns C), D opted in without an address.
function stubBroadcast(rows) {
  on(/insert into notifications/, () => ({ rows: [], rowCount: 3 }));
  on(RECIPIENTS, () => ({ rows, rowCount: rows.length }));
}

describe('admin system announcement broadcast email', () => {
  beforeEach(() => {
    reset();
    resetAuth();
    process.env.SMTP_HOST = 'smtp.test';
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (previousSmtpHost === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = previousSmtpHost;
  });

  it('mails only opted-in recipients that have an address, without changing the response', async () => {
    const token = loginAs({ id: 'admin-1', role: 'super-admin' });
    stubBroadcast([
      { email: 'a@test.local', full_name: 'A' },
      { email: 'b@test.local', full_name: 'B' },
      { email: null, full_name: 'D' },
    ]);

    const res = await request(app).post('/api/admin/system-notifications')
      .set('Cookie', token).send(ANNOUNCEMENT);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 3 });

    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(2));
    const mails = sendMail.mock.calls.map(([mail]) => mail);
    expect(mails.map((mail) => mail.to)).toEqual(['a@test.local', 'b@test.local']);
    for (const mail of mails) expect(mail.subject).toBe(ANNOUNCEMENT.title);
  });

  it('keeps mailing the rest when one send rejects', async () => {
    const token = loginAs({ id: 'admin-1', role: 'super-admin' });
    sendMail.mockRejectedValueOnce(new Error('smtp down'));
    stubBroadcast([
      { email: 'a@test.local', full_name: 'A' },
      { email: 'b@test.local', full_name: 'B' },
    ]);

    const res = await request(app).post('/api/admin/system-notifications')
      .set('Cookie', token).send(ANNOUNCEMENT);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 3 });

    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(2));
    expect(sendMail.mock.calls[1][0].to).toBe('b@test.local');
  });

  // BH-47: the background loop sends in bounded batches of 100, never one
  // unbounded burst. Every recipient is still attempted exactly once.
  it('attempts every send across bounded batches when the list exceeds 100', async () => {
    const token = loginAs({ id: 'admin-1', role: 'super-admin' });
    const recipients = Array.from({ length: 150 }, (_, i) => ({ email: `u${i}@test.local`, full_name: `U${i}` }));
    let inFlight = 0;
    let peak = 0;
    sendMail.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return {};
    });
    stubBroadcast(recipients);

    const res = await request(app).post('/api/admin/system-notifications')
      .set('Cookie', token).send(ANNOUNCEMENT);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 3 });
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(150));
    // Batched, not unbounded: at most 100 in flight, and more than one.
    expect(peak).toBeLessThanOrEqual(100);
    expect(peak).toBeGreaterThan(1);
  });
});
