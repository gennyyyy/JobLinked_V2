import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

import { on, reset, callsOf } from './helpers/db.js';
import { loginAs, resetAuth } from './helpers/auth.js';
import { makeApp } from './helpers/app.js';

const SEEKER = '11111111-1111-1111-1111-111111111111';
const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const OTHER = '33333333-3333-3333-3333-333333333333';
// Real uuids: a malformed job_id / :id now answers 4xx from the load helpers
// (S1) instead of reaching Postgres and raising 22P02.
const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// applications.js loads the job with `select * from job_vacancies where id = $1`.
const publishJob = (s = 'published', company = EMPLOYER) =>
  on((sql) => /from job_vacancies where id = \$1/.test(sql),
    () => ({ rows: [{ id: JOB, title: 'Dev', status: s, company_id: company }] }));

const appRow = { id: APP, job_id: JOB, seeker_id: SEEKER, status: 'Applied', job: { title: 'Dev' } };

const app = makeApp();
beforeEach(() => { reset(); resetAuth(); });

describe('POST /api/applications', () => {
  it('applies to a published job', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    publishJob();
    on((sql) => /insert into job_applications/.test(sql), () => ({ rows: [appRow] }));
    const res = await request(app).post('/api/applications')
      .set('Cookie', token)
      .send({ job_id: JOB });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('Applied');
    expect(callsOf(/insert into job_applications/)[0].params).toEqual([JOB, SEEKER]); // seeker_id from token
    // ADR-060: the employer's notification names the job, never the applicant.
    const notify = callsOf(/insert into notifications/)[0];
    expect(notify.params[3]).toBe('A new applicant applied for Dev.');
    expect(callsOf(/select full_name from job_seekers/)).toHaveLength(0);
  });

  it('409 CONFLICT on a duplicate application', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    publishJob();
    on((sql) => /insert into job_applications/.test(sql), () => {
      const e = new Error('duplicate key'); e.code = '23505'; throw e;
    });
    const res = await request(app).post('/api/applications')
      .set('Cookie', token)
      .send({ job_id: JOB });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('400 BAD_REQUEST when the deadline guard blocks the insert (B3, TOCTOU-safe)', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    publishJob();
    // Postgres evaluates the exists-guard inside the INSERT…SELECT, so a job
    // whose deadline passed returns no row — the handler must 400, not 201.
    on((sql) => /insert into job_applications/.test(sql), () => ({ rows: [] }));
    const res = await request(app).post('/api/applications')
      .set('Cookie', token)
      .send({ job_id: JOB });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.message).toMatch(/deadline/i);
    // The deadline check lives in the write statement itself (current_date),
    // not in a JS compare — no check-then-act window.
    expect(callsOf(/insert into job_applications/)[0].sql).toContain('current_date');
    expect(callsOf(/insert into job_applications/)[0].sql).toContain('deadline');
  });

  it('400 BAD_REQUEST when the job is not accepting applications', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    publishJob('draft');
    const res = await request(app).post('/api/applications')
      .set('Cookie', token)
      .send({ job_id: JOB });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('404 NOT_FOUND when the job does not exist', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await request(app).post('/api/applications')
      .set('Cookie', token)
      .send({ job_id: 'nope' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('403 FORBIDDEN for an employer', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await request(app).post('/api/applications')
      .set('Cookie', token)
      .send({ job_id: 'job-1' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('POST /api/applications/:id/status', () => {
  const loadOwnedApp = () => on((sql) => /where a\.id = \$1/.test(sql), () => ({ rows: [appRow] }));

  // BH-20/BH-21: an interview instant travels with its offset, an explicit null
  // clears, and an absent key leaves the stored column untouched.
  describe('interview field presence semantics', () => {
    const ADMIN = '44444444-4444-4444-4444-444444444444';
    const updateCall = () => callsOf(/update job_applications set/)[0];
    // Resolve the parameter bound to a column from its placeholder index.
    const paramFor = (key) => {
      const m = new RegExp(`${key} = \\$(\\d+)`).exec(updateCall().sql);
      return m ? updateCall().params[Number(m[1]) - 1] : undefined;
    };

    it('stores the explicit +08:00 instant and instructions (BH-20)', async () => {
      const token = loginAs({ id: ADMIN, role: 'super-admin' });
      loadOwnedApp();
      const res = await request(app).post(`/api/applications/${APP}/status`)
        .set('Cookie', token)
        .send({
          status: 'Interview',
          interviewAt: '2026-12-05T14:00:00+08:00',
          interviewInstructions: 'Room 2',
        });
      expect(res.status).toBe(200);
      expect(paramFor('interview_at')).toBe('2026-12-05T14:00:00+08:00');
      expect(paramFor('interview_instructions')).toBe('Room 2');
    });

    it('clears both columns when the client sends explicit nulls (BH-21)', async () => {
      const token = loginAs({ id: ADMIN, role: 'super-admin' });
      loadOwnedApp();
      const res = await request(app).post(`/api/applications/${APP}/status`)
        .set('Cookie', token)
        .send({ status: 'Applied', interviewAt: null, interviewInstructions: null });
      expect(res.status).toBe(200);
      expect(paramFor('interview_at')).toBeNull();
      expect(paramFor('interview_instructions')).toBeNull();
    });

    it('leaves both columns untouched when the keys are absent', async () => {
      const token = loginAs({ id: ADMIN, role: 'super-admin' });
      loadOwnedApp();
      const res = await request(app).post(`/api/applications/${APP}/status`)
        .set('Cookie', token)
        .send({ status: 'Applied' });
      expect(res.status).toBe(200);
      expect(updateCall().sql).not.toMatch(/interview_at/);
      expect(updateCall().sql).not.toMatch(/interview_instructions/);
    });

    it('rejects an unparseable interviewAt with 400 and writes nothing', async () => {
      const token = loginAs({ id: ADMIN, role: 'super-admin' });
      loadOwnedApp();
      const res = await request(app).post(`/api/applications/${APP}/status`)
        .set('Cookie', token)
        .send({ status: 'Interview', interviewAt: 'nope' });
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/valid ISO timestamp/);
      expect(callsOf(/update job_applications set/)).toHaveLength(0);
    });

    // NP-01: the leading date part rolled over in Date.parse and reached the
    // timestamptz column (22008 → 500). A valid day with an impossible time is
    // already NaN — both stay 400.
    it.each([
      ['2026-02-31T10:00:00+08:00'],
      ['2026-02-29T10:00:00+08:00'],
      ['2026-02-10T25:00:00+08:00'],
    ])('rejects %s with 400 and writes nothing', async (interviewAt) => {
      const token = loginAs({ id: ADMIN, role: 'super-admin' });
      loadOwnedApp();
      const res = await request(app).post(`/api/applications/${APP}/status`)
        .set('Cookie', token)
        .send({ status: 'Interview', interviewAt });
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/valid ISO timestamp/);
      expect(callsOf(/update job_applications set/)).toHaveLength(0);
    });
  });

  it('moves the status and writes application_status_history in one transaction', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    loadOwnedApp();
    publishJob('published', EMPLOYER);
    const res = await request(app).post(`/api/applications/${APP}/status`)
      .set('Cookie', token)
      .send({ status: 'Interview', remarks: 'Sat 10am' });
    expect(res.status).toBe(200);
    const history = callsOf(/insert into application_status_history/)[0];
    expect(history.via).toBe('tx');
    expect(history.params).toEqual([APP, 'Interview', 'Sat 10am', EMPLOYER]);
  });

  it('404 NOT_FOUND for a malformed :id (S1: never a 22P02 500)', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await request(app).post('/api/applications/not-a-uuid/status')
      .set('Cookie', token)
      .send({ status: 'Interview' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(callsOf(/begin/)).toHaveLength(0);
  });

  it('400 BAD_REQUEST for an unknown status', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    loadOwnedApp();
    publishJob();
    const res = await request(app).post(`/api/applications/${APP}/status`)
      .set('Cookie', token)
      .send({ status: 'Hired' });
    expect(res.status).toBe(400);
    expect(callsOf(/insert into application_status_history/)).toHaveLength(0);
  });

  it('403 FORBIDDEN when the application belongs to another employer job', async () => {
    const token = loginAs({ id: OTHER, role: 'employer' });
    loadOwnedApp();
    publishJob();
    const res = await request(app).post(`/api/applications/${APP}/status`)
      .set('Cookie', token)
      .send({ status: 'Interview' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('GET /api/applications/company/:companyId', () => {
  const RESUME = {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    file_name: 'cv.pdf',
    file_path: `resumes/${SEEKER}/cv.pdf`,
    uploaded_at: '2026-11-30T00:00:00.000Z',
  };

  it("embeds the seeker's current resume (ADR-066)", async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const row = { ...appRow, seeker: { id: SEEKER, full_name: 'Test Seeker' }, resume: RESUME };
    on((sql) => /where j\.company_id = \$1/.test(sql), () => ({ rows: [row] }));
    const res = await request(app).get(`/api/applications/company/${EMPLOYER}`)
      .set('Cookie', token);
    expect(res.status).toBe(200);
    const list = callsOf(/where j\.company_id = \$1/)[0];
    expect(list.params).toEqual([EMPLOYER]);
    expect(list.sql).toMatch(/json_build_object\('id', s\.id/);
    // Exactly the one-resume subselect, keyed by the application's seeker.
    expect(list.sql).toMatch(/json_build_object\('id', r\.id, 'file_name', r\.file_name, 'file_path', r\.file_path, 'uploaded_at', r\.uploaded_at\)\s+from resumes r where r\.seeker_id = a\.seeker_id limit 1/);
    expect(res.body[0].seeker.full_name).toBe('Test Seeker');
    expect(res.body[0].resume).toEqual(RESUME);
  });

  it('carries resume: null for an applicant without a resume', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const row = { ...appRow, seeker: { id: SEEKER, full_name: 'Test Seeker' }, resume: null };
    on((sql) => /where j\.company_id = \$1/.test(sql), () => ({ rows: [row] }));
    const res = await request(app).get(`/api/applications/company/${EMPLOYER}`)
      .set('Cookie', token);
    expect(res.status).toBe(200);
    expect(res.body[0]).toHaveProperty('resume');
    expect(res.body[0].resume).toBeNull();
  });
});

describe('GET /api/applications/mine', () => {
  const history = [
    { status: 'Applied', changed_at: '2026-01-01T00:00:00.000Z' },
    { status: 'Under Review', changed_at: '2026-01-03T00:00:00.000Z' },
  ];

  it('embeds each application\'s status history and passes the row through', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    on((sql) => /where a\.seeker_id = \$1/.test(sql), () => ({ rows: [{ ...appRow, history }] }));
    const res = await request(app).get('/api/applications/mine')
      .set('Cookie', token);
    expect(res.status).toBe(200);
    const mine = callsOf(/application_status_history h where h\.application_id = a\.id/)[0];
    expect(mine.sql).toMatch(/from job_applications a/);
    // ADR-066: the resume embed is employer/admin-only — the seeker's own list
    // stays lean.
    expect(mine.sql).not.toMatch(/from resumes/);
    expect(mine.params).toEqual([SEEKER]); // seeker_id from the token, not the client
    expect(res.body[0].history).toEqual(history);
  });
});

describe('GET /api/applications/:id/history', () => {
  // Postgres, not the route, returns the order — so the canned reply sorts by
  // the direction the statement actually asked for. A regression back to
  // `desc` therefore flips the response and fails the first assertion.
  const rows = [
    { status: 'Applied', changed_at: '2026-01-01T00:00:00.000Z' },
    { status: 'Interview', changed_at: '2026-01-02T00:00:00.000Z' },
  ];

  it('returns the stages oldest first so the timeline reads forwards (BH-08)', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    on((sql) => /where a\.id = \$1/.test(sql), () => ({ rows: [appRow] }));
    on((sql) => /from application_status_history where application_id = \$1/.test(sql),
      (_params, sql) => ({ rows: / order by changed_at desc$/.test(sql) ? [...rows].reverse() : rows }));

    const res = await request(app).get(`/api/applications/${APP}/history`)
      .set('Cookie', token);

    expect(res.status).toBe(200);
    expect(res.body.map((r) => r.status)).toEqual(['Applied', 'Interview']);
    const q = callsOf(/from application_status_history where application_id = \$1/)[0];
    expect(q.sql).toContain('order by changed_at asc');
    expect(q.sql).not.toMatch(/\bdesc\b/i);
    expect(q.params).toEqual([APP]);
  });
});
