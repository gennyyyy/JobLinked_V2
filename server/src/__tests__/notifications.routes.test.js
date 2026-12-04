import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const SEEKER = '11111111-1111-1111-1111-111111111111';
const OWNER = '22222222-2222-2222-2222-222222222222';

const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

// The list endpoint runs three reads: the page, the filtered total, and one
// unfiltered aggregate (unread + all). Match each distinctly.
const PAGE_Q = /select \* from notifications/;
const TOTAL_Q = /count\(\*\)::int as total from notifications/;
const TOTALS_Q = /count\(\*\)::int as all, count\(\*\) filter \(where not is_read\)::int as unread/;

function stubLists({ data = [], total = data.length, unread = 0, all = total } = {}) {
  on(PAGE_Q, () => ({ rows: data }));
  on(TOTAL_Q, () => ({ rows: [{ total }] }));
  on(TOTALS_Q, () => ({ rows: [{ all, unread }] }));
}

const listMine = (qs = '') => {
  const token = loginAs({ id: OWNER, role: 'employer' });
  return request(app).get(`/api/notifications/mine${qs}`).set('Cookie', token);
};

// Notification routes live in admin.js but are user-scoped (auth, not admin).
describe('notifications are user-scoped (auth, not admin-only)', () => {
  it('GET /api/notifications/mine returns the page plus true unread/all totals', async () => {
    const pageRows = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, title: `n${i + 1}`, is_read: i >= 7 }));
    stubLists({ data: pageRows, total: 60, unread: 7, all: 60 });
    const res = await listMine();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 60, unread: 7, all: 60, page: 1, pageSize: 50 });
    expect(res.body.data).toHaveLength(50);
    expect(callsOf(PAGE_Q)[0].params).toEqual([OWNER, 50, 0]);
    expect(callsOf(TOTALS_Q)[0].params).toEqual([OWNER]);
  });

  it('GET /api/notifications/mine?page=2 serves the older 10 with the offset', async () => {
    stubLists({ data: Array.from({ length: 10 }, (_, i) => ({ id: 51 + i })), total: 60, unread: 7, all: 60 });
    const res = await listMine('?page=2');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(2);
    expect(res.body.data).toHaveLength(10);
    expect(callsOf(PAGE_Q)[0].params).toEqual([OWNER, 50, 50]);
  });

  it('search narrows data/total but leaves unread/all alone', async () => {
    stubLists({ data: [{ id: 1, title: 'hello' }], total: 1, unread: 7, all: 60 });
    const res = await listMine('?search=hello');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 1, unread: 7, all: 60 });
    expect(callsOf(PAGE_Q)[0].sql).toContain('title ilike $2 or message ilike $2');
    expect(callsOf(PAGE_Q)[0].params).toEqual([OWNER, '%hello%', 50, 0]);
    expect(callsOf(TOTAL_Q)[0].params).toEqual([OWNER, '%hello%']);
    // The aggregate must ignore the filter (BH-18 contract).
    expect(callsOf(TOTALS_Q)[0].sql).not.toContain('ilike');
    expect(callsOf(TOTALS_Q)[0].params).toEqual([OWNER]);
  });

  it('search escapes LIKE metacharacters', async () => {
    stubLists();
    await listMine(`?search=${encodeURIComponent('50%_off')}`);
    expect(callsOf(TOTAL_Q)[0].params[1]).toBe('%50\\%\\_off%');
  });

  it('GET /api/notifications/mine?unreadOnly=1 filters the page and total only', async () => {
    stubLists({ data: [], total: 0, unread: 7, all: 60 });
    const res = await listMine('?unreadOnly=1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 0, unread: 7, all: 60 });
    expect(callsOf(PAGE_Q)[0].sql).toContain('is_read = false');
    expect(callsOf(TOTAL_Q)[0].sql).toContain('is_read = false');
    expect(callsOf(TOTALS_Q)[0].params).toEqual([OWNER]);
  });

  it('invalid page/pageSize → 400 without querying', async () => {
    for (const qs of ['?page=0', '?page=abc', '?page=1.5', '?pageSize=0']) {
      const res = await listMine(qs);
      expect(res.status, qs).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    }
    expect(callsOf(/from notifications/)).toHaveLength(0);
  });

  it('POST /api/notifications/:id/read scopes by the token user_id', async () => {
    const token = loginAs({ id: OWNER, role: 'employer' });
    on(/update notifications set is_read = true where id = \$1 and user_id = \$2 returning id/, () => ({ rows: [{ id: 5 }] }));
    const res = await request(app).post('/api/notifications/5/read').set('Cookie', token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ read: true });
    expect(callsOf(/update notifications set is_read = true where id = \$1 and user_id = \$2 returning id/)[0].params).toEqual(['5', OWNER]);
  });

  it('POST /api/notifications/:id/read → 404 for another user\'s row (matches DELETE, Addendum C)', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    on(/update notifications set is_read = true/, () => ({ rows: [] }));
    const res = await request(app).post('/api/notifications/5/read').set('Cookie', token);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('POST /api/notifications/:id/read → 400 on a non-numeric id, no db write', async () => {
    const token = loginAs({ id: OWNER, role: 'employer' });
    const res = await request(app).post('/api/notifications/abc/read').set('Cookie', token);
    expect(res.status).toBe(400);
    expect(callsOf(/update notifications set is_read/)).toHaveLength(0);
  });

  it('POST /api/notifications/read-all marks the caller unread as read', async () => {
    const token = loginAs({ id: OWNER, role: 'employer' });
    const res = await request(app).post('/api/notifications/read-all').set('Cookie', token);
    expect(res.status).toBe(200);
    expect(callsOf(/update notifications set is_read = true where user_id = \$1 and is_read = false/)[0].params).toEqual([OWNER]);
  });

  it('DELETE /api/notifications/:id deletes the caller row', async () => {
    const token = loginAs({ id: OWNER, role: 'employer' });
    on((sql) => /delete from notifications where id = \$1 and user_id = \$2/.test(sql), () => ({ rowCount: 1 }));
    const res = await request(app).delete('/api/notifications/5').set('Cookie', token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true });
    expect(callsOf(/delete from notifications where id = \$1 and user_id = \$2/)[0].params).toEqual(['5', OWNER]);
  });

  it('DELETE /api/notifications/:id → 404 when the row belongs to another user', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    on((sql) => /delete from notifications/.test(sql), () => ({ rowCount: 0 }));
    const res = await request(app).delete('/api/notifications/9').set('Cookie', token);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('DELETE /api/notifications/:id → 400 on a non-numeric id, no db write', async () => {
    const token = loginAs({ id: OWNER, role: 'employer' });
    const res = await request(app).delete('/api/notifications/abc').set('Cookie', token);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/delete from notifications/)).toHaveLength(0);
  });

  it('401 UNAUTHORIZED without a token', async () => {
    const res = await request(app).get('/api/notifications/mine');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});

// Document review: PATCH /documents/:id tells the employer when PESO marks a
// document verified, rejected, or missing — and stays silent for every other
// status (a re-review to `pending` is not news).
describe('PATCH /api/documents/:id notifies the employer', () => {
  const ADMIN = '33333333-3333-3333-3333-333333333333';
  const DOC = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const COMPANY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  const patchDoc = (body) => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    return request(app).patch(`/api/documents/${DOC}`)
      .set('Cookie', token).send(body);
  };

  const stubReview = (status) => {
    on(/update employer_documents set status/, () => ({
      rows: [{ id: DOC, company_id: COMPANY, doc_type: 'business_permit', status }],
    }));
    on(/select id from employers/, () => ({ rows: [{ id: COMPANY }] }));
  };

  it('sends one document notification when a document is marked missing', async () => {
    stubReview('missing');
    const res = await patchDoc({ status: 'missing', remarks: 'Expired permit' });
    expect(res.status).toBe(200);
    const inserts = callsOf(/insert into notifications/);
    expect(inserts).toHaveLength(1);
    const [userId, type, title, message, link] = inserts[0].params;
    expect(userId).toBe(COMPANY);
    expect(type).toBe('document');
    expect(title).toBe('Document missing');
    expect(message).toContain('business permit');
    // ADR-060: no company identity and no PESO remarks in the copy — the
    // employer reads both on the accreditation page.
    expect(message).not.toContain('Acme Corp');
    expect(message).not.toContain('Expired permit');
    expect(link).toBe('/employer/accreditation');
  });

  it('keeps exactly one notification for verified', async () => {
    stubReview('verified');
    const res = await patchDoc({ status: 'verified' });
    expect(res.status).toBe(200);
    const inserts = callsOf(/insert into notifications/);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].params[2]).toBe('Document verified');
  });

  it('sends nothing when the document is set back to pending', async () => {
    stubReview('pending');
    const res = await patchDoc({ status: 'pending' });
    expect(res.status).toBe(200);
    expect(callsOf(/insert into notifications/)).toHaveLength(0);
  });

  it('400 BAD_REQUEST on an unknown status — no update, no notification', async () => {
    const res = await patchDoc({ status: 'archived' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/update employer_documents/)).toHaveLength(0);
    expect(callsOf(/insert into notifications/)).toHaveLength(0);
  });

  it('404 NOT_FOUND for an absent document — no notification', async () => {
    on(/update employer_documents set status/, () => ({ rows: [] }));
    const res = await patchDoc({ status: 'missing' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(callsOf(/insert into notifications/)).toHaveLength(0);
  });
});
