import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// The admin PATCH /admin/jobs/:id allow-list must reject an emptied NOT NULL
// column before the UPDATE: `'' → null` cannot express "clear" for
// `vacancies int not null` (schema.sql:190) or the NOT NULL + CHECK
// `work_arrangement` (schema.sql:183-184), and a null write is a 23502 500.
vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const ADMIN = '44444444-4444-4444-4444-444444444444';
const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

const asAdmin = () => loginAs({ id: ADMIN, role: 'super-admin' });
const stubJob = () => on(/^select \* from job_vacancies where id = \$1$/, () => ({
  rows: [{ id: JOB, title: 'Dev', work_arrangement: 'Hybrid', vacancies: 3, status: 'published' }],
}));

describe('PATCH /api/admin/jobs/:id — NOT NULL columns', () => {
  it('400 BAD_REQUEST when vacancies is emptied, no update', async () => {
    stubJob();
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ vacancies: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
  });

  it('400 BAD_REQUEST when work_arrangement is emptied, no update', async () => {
    stubJob();
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ work_arrangement: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
  });

  it('still updates a nullable text column when it is emptied', async () => {
    stubJob();
    on(/update job_vacancies set/, () => ({ rowCount: 1 }));
    on(/^select \* from job_vacancies where id = \$1$/, () => ({
      rows: [{ id: JOB, title: 'Dev', work_arrangement: 'Hybrid', vacancies: 3, location: null }],
    }));
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ location: '' });
    expect(res.status).toBe(200);
    const update = callsOf(/update job_vacancies set/)[0];
    expect(update.params).toEqual([JOB, null]);
  });
});

// NP-01: Date.parse rolls an impossible day into the next month; the value
// reached the `date` column and Postgres answered SQLSTATE 22008 → 500.
describe('PATCH /api/admin/jobs/:id — deadline calendar (NP-01)', () => {
  it.each(['2026-02-31', '2026-02-29'])('400 BAD_REQUEST for deadline %s, no update', async (deadline) => {
    stubJob();
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ deadline });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'deadline must be a valid date' });
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
  });
});

// BH-35: the review dialog publishes through this generic PATCH, so entering
// `published` here must run the same preflight and side effects as
// POST /admin/jobs/:id/publish — accreditation, deadline floor, fee-flag
// resolution, and the employer "Job published" notification.
const publishableJob = (extra = {}) => ({
  id: JOB, title: 'Dev', status: 'pending', company_id: EMPLOYER, company_name: 'Acme',
  work_arrangement: 'Hybrid', vacancies: 3, deadline: null, tags: [], ...extra,
});
const stubPublishableJob = (extra = {}) =>
  on(/^select \* from job_vacancies where id = \$1$/, () => ({ rows: [publishableJob(extra)] }));
const stubAccreditation = (status) =>
  on(/^select accreditation_status from employers where id = \$1$/, () => ({ rows: [{ accreditation_status: status }] }));
const employerPublishedNotes = () => callsOf(/insert into notifications/)
  .filter((c) => c.params[0] === EMPLOYER && c.params[2] === 'Job published');

describe('PATCH /api/admin/jobs/:id — publish transition (BH-35)', () => {
  it('publishing a held job resolves open fee flags and notifies the employer', async () => {
    stubPublishableJob({ deadline: '2999-01-01' });
    stubAccreditation('approved');
    on(/update job_vacancies set/, () => ({ rowCount: 1 }));
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ status: 'published', remarks: 'approved' });
    expect(res.status).toBe(200);
    const flags = callsOf(/update job_prohibited_flags set resolved/);
    expect(flags).toHaveLength(1);
    expect(flags[0].params).toEqual([JOB, 'cleared', ADMIN]);
    const notes = employerPublishedNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0].params).toEqual([EMPLOYER, 'job', 'Job published',
      '"Dev" is now live on the job board.', '/employer/job-posts']);
  });

  it('409 CONFLICT when the employer is not accredited; no writes', async () => {
    stubPublishableJob();
    stubAccreditation('pending');
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ status: 'published' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'CONFLICT',
      message: 'Employer must be accredited before this post can be published',
    });
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
    expect(callsOf(/update job_prohibited_flags set resolved/)).toHaveLength(0);
    expect(employerPublishedNotes()).toHaveLength(0);
  });

  it('400 BAD_REQUEST when publishing with a past deadline; no writes', async () => {
    stubPublishableJob();
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ status: 'published', deadline: '2000-01-01' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'deadline must be today or later' });
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
    expect(callsOf(/update job_prohibited_flags set resolved/)).toHaveLength(0);
    expect(employerPublishedNotes()).toHaveLength(0);
  });

  it.each(['closed', 'rejected', 'archived'])('does not preflight a %s transition', async (status) => {
    stubPublishableJob();
    on(/update job_vacancies set/, () => ({ rowCount: 1 }));
    const res = await request(app).patch(`/api/admin/jobs/${JOB}`)
      .set('Cookie', asAdmin())
      .send({ status });
    expect(res.status).toBe(200);
    expect(callsOf(/select accreditation_status from employers/)).toHaveLength(0);
    expect(employerPublishedNotes()).toHaveLength(0);
  });
});

describe('POST /api/admin/jobs/:id/publish — invariants (BH-35)', () => {
  it('400 BAD_REQUEST when the job deadline is in the past; no writes', async () => {
    stubPublishableJob({ deadline: '2000-01-01' });
    const res = await request(app).post(`/api/admin/jobs/${JOB}/publish`)
      .set('Cookie', asAdmin());
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'deadline must be today or later' });
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
    expect(callsOf(/update job_prohibited_flags set resolved/)).toHaveLength(0);
  });

  it('409 CONFLICT when the employer is not accredited; no writes', async () => {
    stubPublishableJob();
    stubAccreditation('pending');
    const res = await request(app).post(`/api/admin/jobs/${JOB}/publish`)
      .set('Cookie', asAdmin());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(callsOf(/update job_vacancies set/)).toHaveLength(0);
    expect(callsOf(/update job_prohibited_flags set resolved/)).toHaveLength(0);
  });

  it('200 with the existing flag resolution and employer notification when approved and not expired', async () => {
    stubPublishableJob({ deadline: '2999-01-01' });
    stubAccreditation('approved');
    on(/update job_vacancies set/, () => ({ rowCount: 1 }));
    const res = await request(app).post(`/api/admin/jobs/${JOB}/publish`)
      .set('Cookie', asAdmin());
    expect(res.status).toBe(200);
    expect(callsOf(/update job_prohibited_flags set resolved/)).toHaveLength(1);
    expect(employerPublishedNotes()).toHaveLength(1);
  });
});
