import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const OTHER = '33333333-3333-3333-3333-333333333333';
const ADMIN = '44444444-4444-4444-4444-444444444444';
// Real uuid: a malformed :id now answers 404 from the load helper (S1).
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const job = (company, status, deadline) => ({
  id: JOB, title: 'Dev', status, company_id: company, company_name: 'Acme', logo_path: null, tags: [], deadline,
});
const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const loadOwnedDraft = (company) =>
  on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [job(company, 'draft')] }));

describe('POST /api/jobs/:id/status', () => {
  it('writes job + job_status_history in the SAME transaction (no two-write drift)', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    let loads = 0;
    // First load (ownership pre-check) is the draft; reload after commit is published.
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [{ ...job(EMPLOYER, loads++ === 0 ? 'draft' : 'published'), remarks: 'PESO note' }] }));
    on(/select accreditation_status from employers/, () => ({ rows: [{ accreditation_status: 'approved' }] }));

    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status: 'published', remarks: 'ok' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('published');
    const sqls = callsOf(/.*/).map((c) => ({ sql: c.sql, via: c.via }));
    const updIdx = sqls.findIndex((c) => /update job_vacancies set status/.test(c.sql) && c.via === 'tx');
    const histIdx = sqls.findIndex((c) => /insert into job_status_history/.test(c.sql) && c.via === 'tx');
    const commitIdx = sqls.findIndex((c) => c.sql === 'commit');
    expect(updIdx).toBeGreaterThan(-1);
    expect(histIdx).toBeGreaterThan(updIdx); // history written after the update...
    expect(commitIdx).toBeGreaterThan(histIdx); // ...and before commit, on the same client
    const hist = callsOf(/insert into job_status_history/)[0];
    // BH-11: an employer's body remarks is ignored; the stored PESO feedback
    // travels to both the job row and the history row.
    expect(hist.params).toEqual([JOB, 'published', 'PESO note', EMPLOYER]);
  });

  it('records the changed_by as the token user, never a param', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    loadOwnedDraft(EMPLOYER);
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [job(EMPLOYER, 'closed')] }));
    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status: 'closed' });
    expect(res.status).toBe(200);
    expect(callsOf(/insert into job_status_history/)[0].params).toEqual([JOB, 'closed', undefined, EMPLOYER]);
  });

  it('400 BAD_REQUEST for an unknown status', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    loadOwnedDraft(EMPLOYER);
    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status: 'teleported' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/insert into job_status_history/)).toHaveLength(0);
  });

  it('404 NOT_FOUND for a malformed id (S1: never a 22P02 500)', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await request(app).post('/api/jobs/not-a-uuid/status')
      .set('Cookie', token)
      .send({ status: 'closed' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(callsOf(/begin/)).toHaveLength(0);
  });

  it('403 FORBIDDEN when the job belongs to another employer', async () => {
    const token = loginAs({ id: OTHER, role: 'employer' });
    loadOwnedDraft(EMPLOYER);
    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status: 'closed' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  // The PESO review statuses belong to the admin review flow — the same
  // allow-list as PATCH /jobs/:id (one guard, both routes).
  it.each(['pending', 'approved', 'rejected'])('400 for an employer setting the admin-review status %s', async (status) => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    loadOwnedDraft(EMPLOYER);
    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/insert into job_status_history/)).toHaveLength(0);
  });

  it('super-admin keeps the full status enum on POST /status', async () => {
    const token = loginAs({ id: ADMIN, role: 'super-admin' });
    let loads = 0;
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [job(EMPLOYER, loads++ === 0 ? 'draft' : 'approved')] }));
    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status: 'approved' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('approved');
  });
});

// BH-10: transitions INTO published need a today-or-later deadline; a draft may
// carry a stale one, and content-only edits of an already-published post are
// not gated (the employer can fix the date in the same or a later edit).
describe('deadline floor on publish (BH-10)', () => {
  const approved = () => on(/select accreditation_status from employers/, () => ({ rows: [{ accreditation_status: 'approved' }] }));

  it('PATCH 400 when a draft moves to published with a past deadline', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [job(EMPLOYER, 'draft', null)] }));
    approved();
    const res = await request(app).patch(`/api/jobs/${JOB}`)
      .set('Cookie', token)
      .send({ status: 'published', deadline: '2000-01-01' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'deadline must be today or later' });
    expect(callsOf(/update job_vacancies set status/)).toHaveLength(0);
    expect(callsOf(/insert into job_status_history/)).toHaveLength(0);
    expect(callsOf(/begin/)).toHaveLength(0);
  });

  it.each([['2999-01-01'], [null]])('PATCH 200 when a draft moves to published with deadline %s', async (deadline) => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    let loads = 0;
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [job(EMPLOYER, loads++ === 0 ? 'draft' : 'published', deadline)] }));
    approved();
    const res = await request(app).patch(`/api/jobs/${JOB}`)
      .set('Cookie', token)
      .send({ status: 'published', deadline });
    expect(res.status).toBe(200);
    expect(callsOf(/update job_vacancies set status/)[0].params[1]).toBe('published');
  });

  it('PATCH 200 for a content-only edit of a published job with a past stored deadline', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const past = job(EMPLOYER, 'published', '2000-01-01');
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [{ ...past }] }));
    const res = await request(app).patch(`/api/jobs/${JOB}`)
      .set('Cookie', token)
      .send({ title: 'Dev 2' });
    expect(res.status).toBe(200);
    expect(callsOf(/update job_vacancies set title/)).toHaveLength(1);
    // The publish gate is publish-only: no status/history write on a content edit.
    expect(callsOf(/update job_vacancies set status/)).toHaveLength(0);
    expect(callsOf(/insert into job_status_history/)).toHaveLength(0);
  });

  it('POST /:id/status 400 when publishing a job whose stored deadline is past', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [job(EMPLOYER, 'draft', '2000-01-01')] }));
    approved();
    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status: 'published' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'deadline must be today or later' });
    expect(callsOf(/update job_vacancies set status/)).toHaveLength(0);
    expect(callsOf(/begin/)).toHaveLength(0);
  });

  it('POST /:id/status 200 when publishing a job whose stored deadline is future', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    let loads = 0;
    on((sql) => /where j\.id = \$1/.test(sql), () => ({ rows: [job(EMPLOYER, loads++ === 0 ? 'draft' : 'published', '2999-01-01')] }));
    approved();
    const res = await request(app).post(`/api/jobs/${JOB}/status`)
      .set('Cookie', token)
      .send({ status: 'published' });
    expect(res.status).toBe(200);
    expect(callsOf(/update job_vacancies set status/)[0].params[1]).toBe('published');
  });
});
